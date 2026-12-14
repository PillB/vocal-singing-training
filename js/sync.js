/**
 * Saved progress: keep this browser and the account's copy in step.
 *
 * The rule that shapes everything here: practice history is append-only in
 * spirit, so a sync must never be able to lose a session somebody actually
 * did. Two devices are therefore merged, not chosen between — union the takes,
 * keep the furthest-along plan — and the server refuses any write that was not
 * based on the revision the client last read. A refusal is not an error; it
 * means somebody else got there first, so we merge their copy in and write
 * again.
 *
 * Recordings stay in IndexedDB. They are megabytes each and are not what
 * "don't lose my progress" means.
 */
(function (global) {
  "use strict";

  const LS_REV = "vt_sync_rev_v1";
  /**
   * Which account this browser's practice was last synced with, or, while
   * none has synced it, the account the first change made signed in here was
   * made as (ownIfNobodys). A browser is often shared, so the next account to
   * sign in here must not be handed the last one's practice, nor push it to
   * itself, without being asked.
   */
  const LS_OWNER = "vt_sync_owner_v1";
  /**
   * Practice put aside on this browser when somebody chose to use only their
   * own account's copy: [{owner, at, bags: {profileId: bag}}]. It stays on this
   * browser and is merged back when its account signs in here again.
   */
  const LS_ASIDE = "vt_sync_aside_v1";
  /**
   * When this browser stopped being its owner's: {owner, me, since}. Written
   * the moment another account signs in here, and gone when that account
   * leaves. What was done here from `since` on was done by `me`, and stays
   * theirs whatever they answer, or if they leave without answering (RES-2).
   * It is read only while `owner` is still the browser's owner on record.
   */
  const LS_HANDOVER = "vt_sync_handover_v1";
  /** Most entries kept per exercise, matching the browser's own history cap. */
  const HISTORY_CAP = 50;
  /** Attempts at the read-merge-write cycle before giving up until next time. */
  const MAX_ATTEMPTS = 3;
  /** Quiet period after a change before pushing, so a session does not write per rep. */
  const DEBOUNCE_MS = 8000;
  /**
   * Waits before trying a failed sync again, the last one repeating while it
   * keeps failing: soon enough for a dropped connection that comes straight
   * back, sparse enough not to hammer a worker that is down.
   */
  const RETRY_MS = [30000, 120000, 600000];
  /**
   * Failures worth trying again. A signed-out or oversized bag is not, nor a
   * write the worker turned down (a fourth profile): it would say the same.
   */
  const RETRYABLE = new Set(["offline", "error", "conflict"]);
  /** Failures every profile would meet alike, so a sync of several stops at one. */
  const STOPS_ALL = new Set(["offline", "signed_out"]);
  /**
   * Largest body sent as the page closes. Browsers refuse a keepalive request
   * over 64 KiB (shared with anything else leaving at the same moment), so a
   * bigger bag waits for the next visit's sync instead.
   */
  const KEEPALIVE_MAX_BYTES = 60000;
  /**
   * Longest a read or write may take before it counts as a dropped connection
   * and goes to the retry. Without a limit, a request that never answers holds
   * up every sync after it, the retry included. Above the slowest D1 round
   * trips operators report (39 s, docs/34), so a slow write is not cut off.
   */
  const REQUEST_TIMEOUT_MS = 45000;
  /** The weekly goal a profile has until somebody sets one (VTStorage.getGoals). */
  const DEFAULT_WEEKLY_TARGET = 3;

  let timer = null;
  let running = null;
  let runningFor = null;
  // The session the running cycle reads and writes as (RES-1).
  let runningAs = null;
  let lastError = null;
  // The worker's own word for a refused write ("profile_limit"), so the panel
  // can say why instead of promising a retry that will not come.
  let refusedReason = null;
  let lastSyncedAt = null;
  let failures = 0;
  // The owner this page recorded when storage would not keep it (see writeOwner).
  let ownerKept = null;
  // The last restoreAside()'s recordings coming back (see giveRecordingsBack).
  let recordingsBack = Promise.resolve(0);
  // The session signed in on this page a moment ago whose account has not been
  // read yet: the panel says "fetching" rather than "never saved" (FLOW-7).
  let fetchingFor = null;
  // The session the account listener last saw, so a sign-in can be told apart
  // from any other change of the account's state (a /v1/me answer, a plan).
  let seenToken = null;

  // Which profiles hold changes the account has not had yet. Every synced write
  // bumps `version`; a profile is pushed up to the version that was current
  // when its bag was read, so a write that lands mid-sync is not forgotten.
  let version = 0;
  const changedAt = new Map();
  const pushedAt = new Map();
  // What this page itself last wrote or read for each profile, the revision and
  // the copy the account held at it, for the one write a closing page gets.
  // Kept in memory only, so it can never be a number left behind by another
  // account or another tab.
  const confirmed = new Map();
  // Profiles whose last write the worker turned down (a fourth profile), with
  // the version current when that cycle began and the worker's reason. The
  // same write would be turned down again, so no automatic sync (a save's
  // timer still pending, the connection coming back, the tab shown again)
  // sends it until the profile changes here; "Sincronizar ahora" still asks.
  // Kept in memory: the next visit tries once, in case the account has room.
  const refusals = new Map();

  function unpushed(profileId) {
    return (changedAt.get(profileId) || 0) > (pushedAt.get(profileId) || 0);
  }

  /** A profile's synced data changed here: it is to be pushed, and is the account's signed in, if nobody's yet (see ownIfNobodys). */
  function noteChange(profileId) {
    version += 1;
    changedAt.set(profileId, version);
    ownIfNobodys(sessionToken());
  }

  /**
   * A profile's refusal while it still stands: nothing written to the profile
   * since its cycle began. A change made while that cycle was out may not be
   * in what was turned down, so it ends the refusal and is sent.
   * @param {string} profileId Profile.
   * @returns {{before: number, reason: string|null}|null} The refusal, or null.
   */
  function standingRefusal(profileId) {
    const refusal = refusals.get(profileId);
    return refusal && (changedAt.get(profileId) || 0) <= refusal.before ? refusal : null;
  }

  /**
   * Remember a cycle that was turned down, or forget the refusal once the
   * profile went up.
   * @param {string} profileId Profile the cycle was for.
   * @param {{ok: boolean, reason?: string}|null} result The cycle's result.
   * @param {number} before The version current when the cycle began.
   */
  function noteRefusal(profileId, result, before) {
    if (result && result.ok) refusals.delete(profileId);
    else if (result && result.reason === "refused") refusals.set(profileId, { before, reason: refusedReason });
  }

  /** Whether a profile is no longer on this browser (deleted). */
  function deleted(profileId) {
    const list = global.VTStorage.getProfiles?.().list;
    return Array.isArray(list) && !list.some((p) => p.id === profileId);
  }

  /** Profiles other than the active one still holding changes, if they still exist. */
  function otherUnpushed(active) {
    return [...changedAt.keys()].filter((id) => id !== active && !deleted(id) && unpushed(id));
  }

  const listeners = new Set();
  const dataListeners = new Set();

  function emit() {
    const status = getStatus();
    listeners.forEach((fn) => {
      try {
        fn(status);
      } catch (err) {
        console.warn(err);
      }
    });
  }

  /**
   * Subscribe to sync status changes.
   * @param {function} fn Listener.
   * @returns {function} Unsubscribe.
   */
  function onChange(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  /**
   * Subscribe to syncs that changed what this device holds for the active
   * profile: another device's practice arrived, so whatever shows the record
   * is out of date. Not called when a sync only pushed.
   * @param {function} fn Listener.
   * @returns {function} Unsubscribe.
   */
  function onDataChange(fn) {
    dataListeners.add(fn);
    return () => dataListeners.delete(fn);
  }

  /**
   * Tell the data listeners, when the profile written to is the one on screen.
   * @param {string} profileId The profile just written to.
   */
  function dataChanged(profileId) {
    if (profileId !== global.VTStorage.getActiveProfileId()) return;
    dataListeners.forEach((fn) => {
      try {
        fn();
      } catch (err) {
        console.warn(err);
      }
    });
  }

  /**
   * JSON with every object's keys in order and empty fields dropped, so two
   * bags holding the same things compare equal however they were built.
   * @param {unknown} value Any JSON value.
   * @returns {string} Canonical text.
   */
  function canonical(value) {
    if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
    if (value && typeof value === "object") {
      const keys = Object.keys(value)
        .filter((k) => value[k] !== null && value[k] !== undefined)
        .sort();
      return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(",")}}`;
    }
    return JSON.stringify(value === undefined ? null : value);
  }

  /** The parts of a bag that are the learner's record, as canonical text. */
  function recordOf(bag) {
    const { v, profileId, savedAt, ...record } = bag || {};
    return canonical(record);
  }

  /** Revision bookkeeping, per profile, so several profiles can sync separately. */
  function readRevs() {
    try {
      const raw = localStorage.getItem(LS_REV);
      const parsed = raw ? JSON.parse(raw) : null;
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  }

  function writeRev(profileId, rev) {
    try {
      const all = readRevs();
      all[profileId] = rev;
      localStorage.setItem(LS_REV, JSON.stringify(all));
    } catch {
      /* private mode */
    }
  }

  function revFor(profileId) {
    const rev = readRevs()[profileId];
    return Number.isFinite(rev) ? rev : 0;
  }

  /** True when there is a signed-in account to sync with. */
  function isAvailable() {
    try {
      return !!global.VTAccount?.getSessionToken?.();
    } catch {
      return false;
    }
  }

  /** The session token signed in now, or null. */
  function sessionToken() {
    try {
      return global.VTAccount?.getSessionToken?.() || null;
    } catch {
      return null;
    }
  }

  /**
   * Whether the session a step started as is gone: signed out, or another
   * account signed in on this browser while a request was out. Every await in
   * a cycle is followed by this check, because what the request was for (one
   * account's practice, read from or written to that account) is nobody's
   * business once somebody else is signed in.
   * @param {string|null} token The session the step started as.
   * @returns {boolean} True when that session is no longer the one here.
   */
  function sessionMoved(token) {
    return sessionToken() !== token;
  }

  /** What a step returns when its session went while it waited. */
  function sessionGone() {
    return { ok: false, reason: "signed_out" };
  }

  /** The signed-in account's id, once /v1/me has said; null before. */
  function accountId() {
    try {
      return global.VTAccount?.getState?.().account?.id || null;
    } catch {
      return null;
    }
  }

  function readOwner() {
    if (ownerKept) return ownerKept;
    try {
      return localStorage.getItem(LS_OWNER) || null;
    } catch {
      return null;
    }
  }

  function writeOwner(id) {
    if (!id) return;
    try {
      localStorage.setItem(LS_OWNER, id);
      ownerKept = null;
    } catch {
      // Storage refused (the origin's quota is full, or site data is blocked).
      // No owner on file reads as practice from before anyone signed in, which
      // merges into whoever signs in next, so the next account would be handed
      // this practice unasked. The page keeps the owner instead (RES-6). It
      // does not outlive a reload: a sign-in after one, with storage still
      // refusing, is not asked.
      ownerKept = id;
    }
  }

  /** The handover on record (see LS_HANDOVER), or null. */
  function readHandover() {
    try {
      const h = JSON.parse(localStorage.getItem(LS_HANDOVER) || "null");
      return h && typeof h.owner === "string" && ms(h.since) ? h : null;
    } catch {
      return null;
    }
  }

  /**
   * Record a handover, or clear it with null. Not kept in memory when storage
   * refuses it, unlike the owner: setting practice aside needs storage too,
   * and fails as a whole when it has none (see putAside).
   */
  function writeHandover(h) {
    try {
      if (h) localStorage.setItem(LS_HANDOVER, JSON.stringify(h));
      else localStorage.removeItem(LS_HANDOVER);
    } catch {
      /* no handover on record: everything goes aside, as before RES-2 */
    }
  }

  /** A short one-way fingerprint (FNV-1a) of a session token, so the token itself is never copied. */
  function tokenPrint(token) {
    if (!token) return null;
    let h = 0x811c9dc5;
    for (let i = 0; i < token.length; i += 1) {
      h ^= token.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h.toString(36);
  }

  /**
   * Whether a handover on record was noted for this sign-in. A sign-in made on
   * a page without this file (admin.html loads account.js alone) replaces the
   * session without telling sync, and leaves the last record behind it. A
   * record from before the fingerprint was kept counts as this sign-in's.
   */
  function handoverIsFor(h, token) {
    return !h.tok || h.tok === tokenPrint(token);
  }

  /**
   * Somebody just signed in. If this browser's practice is another account's,
   * note when it stopped being theirs: everything done here from now on is
   * the newcomer's, even before they answer whose the rest is.
   */
  function noteHandover() {
    const owner = readOwner();
    const me = accountId();
    const tok = tokenPrint(sessionToken());
    writeHandover(owner && owner !== me ? { owner, me, since: new Date().toISOString(), tok } : null);
  }

  /** The put-aside list, dropping anything malformed. */
  function readAside() {
    try {
      const raw = localStorage.getItem(LS_ASIDE);
      const list = raw ? JSON.parse(raw) : [];
      return Array.isArray(list)
        ? list.filter((e) => e && typeof e.owner === "string" && e.bags && typeof e.bags === "object")
        : [];
    } catch {
      return [];
    }
  }

  /** @returns {boolean} Whether the list was stored. */
  function writeAside(list) {
    try {
      if (!list.length) localStorage.removeItem(LS_ASIDE);
      else localStorage.setItem(LS_ASIDE, JSON.stringify(list));
      return true;
    } catch {
      return false;
    }
  }

  /** Every profile on this browser. */
  function localProfileIds() {
    const list = global.VTStorage.getProfiles?.().list;
    return Array.isArray(list) && list.length ? list.map((p) => p.id) : [global.VTStorage.getActiveProfileId()];
  }

  /**
   * Whether a bag holds anything somebody did: a take, a day practised, a
   * plan, a goal, a review. A first visit writes an empty day ledger, which
   * is nobody's practice.
   */
  /** Whether any of a bag's lists (reviews, hold logs, pitch checks) holds an entry. */
  function bagHasLists(bag) {
    return ["reviews", "holdLogs", "pitchChecks"].some((k) => Array.isArray(bag[k]) && bag[k].length > 0);
  }

  function bagHasPractice(bag) {
    if (!bag) return false;
    const rows = Object.values(bag.progress || {});
    if (rows.some((r) => r && ((r.history || []).length || Number(r.completedCount) > 0))) return true;
    if (bagHasLists(bag)) return true;
    if (bag.weekPlan || bag.goals || bag.loop) return true;
    if (bag.achievements && Object.values(bag.achievements).some(Boolean)) return true;
    return !!(bag.days && bag.days.days && Object.keys(bag.days.days).length);
  }

  function deviceHasPractice() {
    return localProfileIds().some((id) => bagHasPractice(global.VTStorage.readSyncBag(id)));
  }

  /**
   * Whose this browser's practice is, as far as a sync may act on it.
   *   mine     the signed-in account is on record (it synced it last, or
   *            made the first change here while signed in); or nobody is
   *            (practice from before any sign-in, which merges on the first
   *            sign-in as it always has); or there is no practice here at all.
   *   other    another account is on record and it holds practice. Nothing
   *            is merged or sent until the person signed in chooses.
   *   unknown  an owner is on file and the account has not said who it is.
   * @returns {{state: "mine"|"other"|"unknown", owner: string|null, me: string|null}} Answer.
   */
  function ownerState() {
    const owner = readOwner();
    const me = accountId();
    if (!owner) return { state: "mine", owner, me };
    if (!me) return { state: "unknown", owner, me };
    if (owner === me || !deviceHasPractice()) return { state: "mine", owner, me };
    return { state: "other", owner, me };
  }

  /**
   * Whose this browser's practice is, as getStatus() reports it, from one
   * look (ownerState reads every profile's bag when the account is known).
   * `waiting` is true while the practice may be another account's and nobody
   * has said whose: the question waits ("other"), or the account has not said
   * who it is yet ("unknown") and a handover from the owner on file is on
   * record for this sign-in. The record outlives a reload and the account's
   * id does not (it waits for /v1/me, and all page long offline), so "other"
   * alone reads as nobody waiting after every reload. Tu camino writes
   * nothing meanwhile (js/voice-path.js): sync keeps what it writes with the
   * earlier owner.
   * @returns {{other: boolean, waiting: boolean}} Answer.
   */
  function ownerFlags() {
    try {
      if (!isAvailable()) return { other: false, waiting: false };
      const s = ownerState();
      if (s.state !== "unknown") return { other: s.state === "other", waiting: s.state === "other" };
      const h = readHandover();
      return { other: false, waiting: !!h && h.owner === s.owner && handoverIsFor(h, sessionToken()) };
    } catch {
      return { other: false, waiting: false };
    }
  }

  /**
   * Merge back whatever was put aside for this account on this browser, and
   * mark it to be pushed: it is that account's own practice.
   * @param {string} me Signed-in account id.
   * @returns {boolean} Whether any profile got practice back.
   */
  function restoreAside(me) {
    const list = readAside();
    const entry = list.find((e) => e.owner === me);
    if (!entry) return false;
    recordingsBack = giveRecordingsBack(me);
    const left = {};
    let restored = false;
    for (const [profileId, bag] of Object.entries(entry.bags)) {
      // A profile no longer on this browser keeps its copy aside.
      if (deleted(profileId)) {
        left[profileId] = bag;
        continue;
      }
      const merged = mergeBag(ownBag(profileId), bag);
      global.VTStorage.writeSyncBag(merged, profileId);
      noteChange(profileId);
      dataChanged(profileId);
      restored = true;
    }
    const rest = list.filter((e) => e !== entry);
    if (Object.keys(left).length) rest.push({ ...entry, bags: left });
    writeAside(rest);
    return restored;
  }

  /**
   * Set this browser's recorded takes aside with the rest of its practice
   * (RES-7). They live in IndexedDB, apart from the bags; a failure leaves
   * them listed, and says so in the console, rather than failing the answer.
   * @param {string} owner Whose they are.
   * @param {{from?: number, to?: number}} range When they were made (ms).
   * @returns {Promise<number>} How many were set aside.
   */
  async function recordingsAside(owner, range) {
    try {
      return (await global.VTStorage.setRecordingsAside?.(owner, range)) || 0;
    } catch (err) {
      console.warn(err);
      return 0;
    }
  }

  /**
   * Give back the recorded takes set aside for this account, and redraw what
   * lists them once they are back.
   * @param {string} me The account signed in.
   * @returns {Promise<number>} How many came back.
   */
  async function giveRecordingsBack(me) {
    try {
      const n = (await global.VTStorage.restoreRecordings?.(me)) || 0;
      if (n) dataChanged(global.VTStorage.getActiveProfileId());
      return n;
    } catch (err) {
      console.warn(err);
      return 0;
    }
  }

  /**
   * Parse an ISO date into milliseconds, or 0.
   * @param {unknown} value ISO string.
   * @returns {number} Milliseconds.
   */
  function ms(value) {
    const t = Date.parse(String(value || ""));
    return Number.isFinite(t) ? t : 0;
  }

  /*
   * The account's copy is data from outside this browser. The worker keeps
   * any object under 512 KB, so an old or broken client, or anybody holding a
   * session token, can put any shape there, and whatever a merge keeps is
   * written here and sent back to every device. A merge therefore reads both
   * sides through the shapes below first, as js/practice-days.js and
   * js/daily-loop.js do for their own bags (CXSS-1, RES-4): numbers are
   * numbers, closed lists hold their own values, lists are lists, and a
   * moment far in the future (which would stay first for ever) is not kept.
   * Fields this build does not know are left as they are, so a newer build's
   * data survives an older build's merge.
   */

  /**
   * How far ahead of this device's clock an entry may be dated and still be
   * kept. Generous on purpose: a device a day or a month off is honest and its
   * practice must not be dropped (and pushed back without it), while one too
   * far off to be honest cannot sync at all, because TLS refuses certificates
   * outside their validity window (90 days for the ones the worker is served
   * with). A hold dated 2099 is far past it.
   */
  const FUTURE_SLACK_MS = 400 * 86400000;
  /**
   * Highest week a plan is taken to be at. The plan has twelve weeks, but a
   * review after the twelfth keeps counting (js/app.js submitWeekReview), so
   * twelve would throw away real plans; a year of weekly reviews is the bound.
   */
  const MAX_PLAN_WEEK = 52;
  /** Most sessions a weekly goal can ask for (the picker offers 3, 5 and 7). */
  const MAX_WEEKLY_TARGET = 21;
  const PLAN_STATUSES = ["idle", "active", "review"];
  const VERDICTS = ["improved", "continue"];

  /** A plain object, or null for anything else (an array, a number, null). */
  function obj(value) {
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  }

  /** A list, whatever was stored in its place: an object's values, or nothing. */
  function list(value) {
    if (Array.isArray(value)) return value;
    return obj(value) ? Object.values(value) : [];
  }

  /** A whole number of at least zero, or `fallback`. */
  function whole(value, fallback = 0) {
    const n = Math.floor(Number(value));
    return value !== null && value !== "" && Number.isFinite(n) && n >= 0 ? n : fallback;
  }

  /** A finite number, or null. */
  function num(value) {
    const n = Number(value);
    return value !== null && value !== undefined && value !== "" && Number.isFinite(n) ? n : null;
  }

  /** The same moment as text when it is one a device could have written, else null. */
  function when(value) {
    const t = ms(value);
    return t > 0 && t <= Date.now() + FUTURE_SLACK_MS ? String(value) : null;
  }

  /** A week element from the catalogue's closed list, or null. Without the list, any text. */
  function element(value) {
    if (typeof value !== "string") return null;
    const known = global.VT_WEEK_ELEMENTS;
    return !Array.isArray(known) || known.includes(value) ? value : null;
  }

  /** A field coerced only when the copy carries it. */
  function present(entry, key, fix) {
    return key in entry ? { [key]: fix(entry[key]) } : {};
  }

  /** One take, or null when it has no id or no believable time. */
  function normalizeTake(entry) {
    const e = obj(entry);
    if (!e || (typeof e.id !== "string" && typeof e.id !== "number") || !when(e.at)) return null;
    return {
      ...e,
      id: String(e.id),
      at: when(e.at),
      ...present(e, "updatedAt", when),
      ...present(e, "score", num),
      ...present(e, "durationSec", (x) => Math.max(0, num(x) || 0))
    };
  }

  /**
   * One exercise's row. The count is a whole number and never below the takes
   * the row lists.
   */
  function normalizeRow(row) {
    const r = obj(row);
    if (!r) return null;
    const history = list(r.history).map(normalizeTake).filter(Boolean);
    return {
      ...r,
      completedCount: Math.max(whole(r.completedCount), history.length),
      history,
      lastScore: num(r.lastScore),
      lastAt: when(r.lastAt)
    };
  }

  function normalizeProgress(progress) {
    const out = {};
    for (const [id, row] of Object.entries(obj(progress) || {})) {
      const r = id === "__proto__" ? null : normalizeRow(row);
      if (r) out[id] = r;
    }
    return out;
  }

  /** One held note: a believable time and a number of seconds, or null. */
  function normalizeHold(entry) {
    const e = obj(entry);
    const seconds = e ? num(e.seconds) : null;
    if (!e || !when(e.at) || seconds === null || seconds < 0) return null;
    return { ...e, at: when(e.at), seconds };
  }

  /** One week's review: its numbers and closed lists checked, its notes left as text. */
  function normalizeReview(entry) {
    const e = obj(entry);
    if (!e || !when(e.at)) return null;
    return {
      ...e,
      at: when(e.at),
      ...present(e, "week", (x) => whole(x, null)),
      ...present(e, "weekNumber", (x) => whole(x, null)),
      ...present(e, "checkInCount", (x) => whole(x, 0)),
      ...present(e, "element", element),
      ...present(e, "verdict", (x) => (VERDICTS.includes(x) ? x : null))
    };
  }

  /** The 12-week plan, or null when its week is not one a plan reaches. */
  function normalizeWeekPlan(plan) {
    const p = obj(plan);
    const week = p ? whole(p.weekNumber, 0) : 0;
    if (!p || week < 1 || week > MAX_PLAN_WEEK) return null;
    return {
      ...p,
      weekNumber: week,
      element: element(p.element),
      status: PLAN_STATUSES.includes(p.status) ? p.status : "idle",
      completedElements: [...new Set(list(p.completedElements).map(element).filter(Boolean))],
      checkIns: list(p.checkIns),
      reviews: list(p.reviews).map(normalizeReview).filter(Boolean),
      startedAt: when(p.startedAt),
      ...present(p, "updatedAt", when)
    };
  }

  /** The weekly goal, or null when its target is not a number of sessions. */
  function normalizeGoals(goals) {
    const g = obj(goals);
    const target = g ? whole(g.weeklySessionsTarget, 0) : 0;
    if (!g || target < 1 || target > MAX_WEEKLY_TARGET) return null;
    return { ...g, weeklySessionsTarget: target, ...present(g, "updatedAt", when) };
  }

  /** Achievement flags: earned or not. */
  function normalizeFlags(flags) {
    const out = {};
    for (const [id, on] of Object.entries(obj(flags) || {})) if (on && id !== "__proto__") out[id] = true;
    return out;
  }

  /**
   * One pitch check (js/pitch-check.js): an id, a believable time and its
   * trials as a list, or null. Its numbers stay as the check wrote them; the
   * page reads them through VTPitchCheck, which escapes what it draws.
   */
  function normalizeCheck(entry) {
    const e = obj(entry);
    if (!e || typeof e.id !== "string" || !when(e.at) || !Array.isArray(e.trials)) return null;
    return { ...e, at: when(e.at) };
  }

  /**
   * Both devices' checks, one per id, newest first. Each device keeps 12
   * (js/pitch-check.js KEEP, which trims to its newest and its baseline);
   * the union is trimmed the same way when the page has that file, else to 24.
   * A join (QA-99 laws): two copies of one id keep the one whose canonical
   * text sorts last, and checks of one moment go by id, so neither which copy
   * is local nor the order they arrive in changes what is kept.
   */
  function mergeChecks(local, remote) {
    const byId = new Map();
    for (const c of [...list(local), ...list(remote)]) {
      const had = c && byId.get(c.id);
      if (c && (!had || canonical(c) > canonical(had))) byId.set(c.id, c);
    }
    const all = [...byId.values()].sort((x, y) => ms(y.at) - ms(x.at) || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
    const PC = global.VTPitchCheck;
    return PC && typeof PC.tidy === "function" ? PC.tidy(all) : all.slice(0, 24);
  }

  /**
   * A whole bag read through the shapes above. The day ledger and the loop's
   * memory are left to their own merges, which normalize them.
   * @param {object} bag A sync bag, this browser's or the account's.
   * @returns {object} The same bag, with every field it may keep in its own shape.
   */
  function normalizeBag(bag) {
    const b = obj(bag) || {};
    return {
      progress: normalizeProgress(b.progress),
      weekPlan: normalizeWeekPlan(b.weekPlan),
      reviews: list(b.reviews).map(normalizeReview).filter(Boolean),
      holdLogs: list(b.holdLogs).map(normalizeHold).filter(Boolean),
      goals: normalizeGoals(b.goals),
      achievements: normalizeFlags(b.achievements),
      // The day ledger in the shapes its merge reads: day keys that are days,
      // rest days spent that could have been (QA-99 round 2, M2).
      days: global.VTDays?.clean ? global.VTDays.clean(b.days) : obj(b.days),
      loop: obj(b.loop),
      pitchChecks: list(b.pitchChecks).map(normalizeCheck).filter(Boolean)
    };
  }

  /** The local calendar day of a moment, as the day ledger names it, or null. */
  function dayOf(at) {
    const d = new Date(at);
    if (!Number.isFinite(d.getTime())) return null;
    const pad = (n) => String(n).padStart(2, "0");
    return global.VTDays?.dayKey?.(d) || `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  /** One exercise's row over `history` (newest first), counted `completedCount`. */
  function rowOf(base, history, completedCount) {
    const sorted = history.slice().sort((x, y) => ms(y.at) - ms(x.at));
    const scored = sorted.find((h) => h.score !== null && h.score !== undefined);
    return {
      ...base,
      completedCount,
      history: sorted,
      lastScore: scored ? scored.score : null,
      lastAt: sorted.length ? sorted[0].at : null
    };
  }

  /**
   * Every exercise's row split at `since`. The earlier row keeps the count of
   * takes the history cap no longer lists; the later one counts its own.
   */
  function splitProgress(progress, since) {
    const before = {};
    const after = {};
    for (const [id, row] of Object.entries(progress)) {
      const late = row.history.filter((h) => ms(h.at) >= since);
      if (!late.length) {
        before[id] = row;
        continue;
      }
      after[id] = rowOf({}, late, late.length);
      const early = row.history.filter((h) => ms(h.at) < since);
      const count = Math.max(early.length, row.completedCount - late.length);
      if (count > 0) before[id] = rowOf(row, early, count);
    }
    return { before, after };
  }

  /**
   * The day ledger of a part split off at a handover, rebuilt from its takes
   * as the app records them (js/practice-days.js record()): one count and the
   * take's time on the day it was sung. A held note is part of its take and
   * adds nothing of its own. No rest record: the ledger's merge works the
   * bank out from the days practised and spent, its own and the account's
   * (VTDays.merge, QA-99).
   */
  function daysOf(part) {
    const days = {};
    for (const [ex, row] of Object.entries(part.progress)) {
      for (const h of row.history) {
        const key = h.day || dayOf(h.at);
        if (!key) continue;
        const day = days[key] || (days[key] = { sec: 0, n: 0, ex: [] });
        day.sec += Math.max(0, Number(h.durationSec) || 0);
        day.n += 1;
        if ((h.score !== null && h.score !== undefined) || h.rated) day.saved = true;
        if (!day.ex.includes(ex)) day.ex.push(ex);
      }
    }
    return Object.keys(days).length ? { v: 1, days, backfilled: true } : null;
  }

  /**
   * What stays the owner's of a day the split-off part also sang on: the
   * time and count left, the exercises and the rating the owner's own takes
   * show (`mine`, the owner's part rebuilt by daysOf), or that the split-off
   * part did not bring. A day the owner sang nothing on is dropped whole: its
   * rating, finished routine and exercises were the other person's, and kept
   * they made a practice day, and a rest day, the owner never earned (QA-99
   * round 2, L4).
   */
  function ownersDay(row, gone, mine) {
    const sec = Math.max(0, (Number(row.sec) || 0) - gone.sec);
    const n = Math.max(0, (Number(row.n) || 0) - gone.n);
    if (!n && !sec) return null;
    const own = obj(mine) || { ex: [], saved: false };
    const left = { ...row, sec, n, ex: list(row.ex).filter((id) => !gone.ex.includes(id) || own.ex.includes(id)) };
    if (gone.saved && !own.saved) delete left.saved;
    return left;
  }

  /**
   * The day ledger with a split-off part's days taken out of it, day by day
   * (ownersDay). `mine` is the owner's part's own days (daysOf).
   */
  function lessDays(days, minus, mine) {
    const all = obj(days);
    if (!all || !minus || !obj(all.days)) return days;
    const out = { ...all, days: { ...all.days } };
    for (const [key, m] of Object.entries(minus.days)) {
      const row = obj(out.days[key]);
      if (!row) continue;
      const left = ownersDay(row, m, obj(obj(mine)?.days)?.[key]);
      if (left) out.days[key] = left;
      else delete out.days[key];
    }
    return out;
  }

  /**
   * Split one profile's bag at a moment: what was done here before it, and
   * what after. Takes, held notes and week reviews go by their own time, a
   * goal by when it was set. The plan, the achievements and the daily loop
   * grew from the earlier practice and stay with it; the plan's own reviews
   * carry that person's notes. The day ledger goes by its takes (daysOf).
   * @param {object} bag A sync bag.
   * @param {number} since The moment (ms); 0 keeps everything in `before`.
   * @returns {{before: object, after: object|null}} The two parts.
   */
  function splitBag(bag, since) {
    if (!since) return { before: bag, after: null };
    const b = { v: 1, profileId: bag && bag.profileId, ...normalizeBag(bag) };
    const late = (e) => ms(e.at) >= since;
    const progress = splitProgress(b.progress, since);
    const goals = b.goals && ms(b.goals.updatedAt) >= since ? b.goals : null;
    const after = {
      v: 1,
      profileId: b.profileId,
      progress: progress.after,
      reviews: b.reviews.filter(late),
      holdLogs: b.holdLogs.filter(late),
      goals
    };
    const theirs = planned(daysOf(after), b.days);
    const owners = lessDays(b.days, theirs, daysOf({ progress: progress.before }));
    ownPlans(owners, theirs);
    const days = splitDays(b.days, owners, theirs, since);
    after.days = days.after;
    const before = {
      ...b,
      progress: progress.before,
      reviews: b.reviews.filter((e) => !late(e)),
      holdLogs: b.holdLogs.filter((e) => !late(e)),
      goals: goals ? null : b.goals,
      days: days.before
    };
    return { before, after };
  }

  /**
   * A part's days with the plan each was practised on, as the shared ledger
   * recorded it: daysOf rebuilds the rows from takes, which carry no plan.
   */
  function planned(part, shared) {
    if (!part) return part;
    const rows = obj(obj(shared)?.days) || {};
    for (const [key, row] of Object.entries(part.days)) {
      const from = obj(rows[key]);
      if (from && typeof from.pro === "boolean") row.pro = from.pro;
    }
    return part;
  }

  /**
   * A day both people sang on, a same-day handover: the shared row says Pro
   * when either of them was, since a take while Pro raises the day (VTDays
   * record, QA-99 round 3, F9). Each part's row of it takes its own person's
   * plan instead (QA-99 round 5, F4): the owner's from their last day before
   * it, the newcomer's from their first day after it. Where a part has no such
   * day nothing proves its person's plan, and its row is free (QA-99 round 6,
   * M1): the shared row's Pro may be the other person's, and kept it banked a
   * free person's rest day under Pro's cap once their part met their account.
   * The licence here is no proof either: a handover is split in the
   * newcomer's session or after it left (putAside, setAsideLeaver). A Pro
   * person whose part holds that day alone banks a rest day earned on it
   * under the free cap (stated in docs/41 QA-99). A plan changed on that day,
   * or before that person's next day here, is not told apart.
   */
  function ownPlans(owners, theirs) {
    const mine = obj(obj(owners)?.days);
    if (!mine || !theirs) return;
    for (const [key, row] of Object.entries(theirs.days)) {
      const left = obj(mine[key]);
      if (!left || left.pro !== true) continue;
      left.pro = nearPlan(mine, key, false) ?? false;
      row.pro = nearPlan(theirs.days, key, true) ?? false;
    }
  }

  /** The plan of the nearest day of `days` before `key` (or after it, `later`) that has one. */
  function nearPlan(days, key, later) {
    const near = Object.keys(days)
      .filter((k) => (later ? k > key : k < key) && typeof obj(days[k])?.pro === "boolean")
      .sort();
    const k = later ? near[0] : near[near.length - 1];
    return k ? days[k].pro : undefined;
  }

  /**
   * The two parts of a handover's ledger, each with its own rest record: the
   * bank its own days earned and the rest days its own person spent
   * (VTDays.split), not the shared browser's bank and spent days, which the
   * other person's days helped earn and spend (QA-99 round 3, F4; round 4,
   * C1). The parts' banks are worked out alone, so the two need not add up
   * to the shared one.
   */
  function splitDays(shared, owners, theirs, since) {
    const split = global.VTDays?.split;
    return split ? split(shared, owners, theirs, dayOf(since)) : { before: owners, after: theirs };
  }

  /**
   * Union two histories by take id, newest first. The same id can differ
   * between devices when an automatically recorded take was rated later on
   * one of them; the newer copy is the rated one.
   * @param {Array} a This browser's history.
   * @param {Array} b The account's history.
   * @returns {Array} Every distinct take, uncapped.
   */
  function unionTakes(a, b) {
    const byId = new Map();
    for (const entry of [...list(b), ...list(a)]) {
      if (!entry || !entry.id) continue;
      const prev = byId.get(entry.id);
      if (!prev || ms(entry.updatedAt || entry.at) > ms(prev.updatedAt || prev.at)) byId.set(entry.id, entry);
    }
    return Array.from(byId.values()).sort((x, y) => ms(y.at) - ms(x.at));
  }

  /** One exercise's row on both sides, merged. */
  function mergeRow(a, b) {
    const takes = unionTakes(a.history, b.history);
    const newest = ms(a.lastAt) >= ms(b.lastAt) ? a : b;
    return {
      // Never fewer sessions than distinct takes: two devices that each did
      // three since they last met hold six, and the larger count alone said
      // three (RES-5). Counted before the cap, so it stays a lower bound.
      completedCount: Math.max(Number(a.completedCount) || 0, Number(b.completedCount) || 0, takes.length),
      history: takes.slice(0, HISTORY_CAP),
      lastScore: newest.lastScore ?? null,
      lastAt: newest.lastAt || null
    };
  }

  /**
   * Merge two exercise-progress maps.
   *
   * Histories are unioned by entry id, because the same take can legitimately
   * arrive from two devices and must not be counted twice, and a take only one
   * device has must survive. `completedCount` takes the larger of the two
   * counts and of the takes listed: the history is capped, so it cannot be
   * recomputed from the entries alone.
   *
   * @param {object} local This browser's map.
   * @param {object} remote The account's map.
   * @returns {object} Merged map.
   */
  function mergeProgress(local, remote) {
    const out = {};
    const ids = new Set([...Object.keys(obj(local) || {}), ...Object.keys(obj(remote) || {})]);
    ids.delete("__proto__");
    for (const id of ids) {
      const a = obj(local && local[id]);
      const b = obj(remote && remote[id]);
      out[id] = a && b ? mergeRow(a, b) : a || b;
    }
    return out;
  }

  /**
   * Merge two 12-week plans by picking the one that is further along.
   *
   * Plans are a single state machine, not a list, so they cannot be unioned:
   * the honest answer is "whichever device got further", compared on the week
   * first, then on how many elements it finished, then on when the week
   * started, then on check-ins.
   *
   * Two plans still level after that differ at most in the element picked for
   * a week not started yet. Nothing unpicks an element, so a plan with one is
   * ahead of a plan without; between two picks, the plan changed last wins.
   * Plans saved before they carried a time cannot say when, so the account's
   * copy decides, and every device ends up with the same plan rather than each
   * keeping its own.
   *
   * @param {object|null} local This browser's plan, or null if never written.
   * @param {object|null} remote The account's plan.
   * @returns {object|null} The further-along plan.
   */
  function mergeWeekPlan(local, remote) {
    if (!remote) return local || null;
    if (!local) return remote;
    // When the week started comes before check-ins: changing a week's focus
    // starts it again with none, and that restart is the newer state. Only
    // plans saved before 23 Sep 2026 carry check-ins at all.
    const rank = (plan) => [
      Number(plan.weekNumber) || 0,
      list(plan.completedElements).length,
      ms(plan.startedAt),
      list(plan.checkIns).length
    ];
    const [aw, ae, as, ac] = rank(local);
    const [bw, be, bs, bc] = rank(remote);
    if (aw !== bw) return aw > bw ? local : remote;
    if (ae !== be) return ae > be ? local : remote;
    if (as !== bs) return as > bs ? local : remote;
    if (ac !== bc) return ac > bc ? local : remote;
    if (!local.element !== !remote.element) return local.element ? local : remote;
    return ms(local.updatedAt) > ms(remote.updatedAt) ? local : remote;
  }

  /**
   * Newest first; entries of the same moment in the order of their canonical
   * text, so the list, and which entries the cap keeps, are the same whichever
   * side an entry came from (QA-99). Each item is [canonical text, entry, ms].
   */
  function newestFirst([kx, , tx], [ky, , ty]) {
    return ty - tx || (kx < ky ? -1 : kx > ky ? 1 : 0);
  }

  /**
   * Union two append-only lists that carry an `at` timestamp.
   * @param {Array} local This browser's list.
   * @param {Array} remote The account's list.
   * @param {number} cap Most entries to keep.
   * @returns {Array} Merged list, newest first.
   */
  function mergeLog(local, remote, cap) {
    const byKey = new Map();
    for (const entry of [...list(local), ...list(remote)]) {
      if (!entry) continue;
      // `at` plus the payload is a good enough identity for a log line: two
      // real entries that share both are indistinguishable anyway. Read as
      // canonical text, not JSON.stringify: the same entry written with its
      // keys in another order (another build, another device) is one entry.
      const key = canonical(entry);
      if (!byKey.has(key)) byKey.set(key, [key, entry, ms(entry.at)]);
    }
    return [...byKey.values()].sort(newestFirst).slice(0, cap).map(([, entry]) => entry);
  }

  /**
   * Pick between two copies of a setting by when each was chosen.
   *
   * A setting has no history to union, so the one chosen last wins, and one
   * never chosen (a default) loses to one that was. Copies saved before
   * settings carried the time cannot say when: back then every device pushed
   * its own, untouched defaults included, so the account often holds the
   * default of a device where nobody chose anything. Between two of those, one
   * that differs from the default is the one somebody chose. When that still
   * cannot tell, the account's copy decides, so every device ends up with the
   * same value rather than each keeping its own.
   *
   * @param {object|null} local This browser's copy.
   * @param {object|null} remote The account's copy.
   * @param {function(object): boolean} isDefault Whether a copy holds the default.
   * @returns {object|null} The copy to keep.
   */
  function newerSetting(local, remote, isDefault) {
    if (!local) return remote || null;
    if (!remote) return local;
    const a = ms(local.updatedAt);
    const b = ms(remote.updatedAt);
    if (a || b) return a > b ? local : remote;
    return isDefault(remote) && !isDefault(local) ? local : remote;
  }

  /** Whether a copy of the goals still holds the weekly goal nobody set. */
  function isDefaultGoals(goals) {
    return (Number(goals.weeklySessionsTarget) || DEFAULT_WEEKLY_TARGET) === DEFAULT_WEEKLY_TARGET;
  }

  /**
   * Merge a whole sync bag.
   * @param {object} local This browser's bag.
   * @param {object} remote The account's bag, or null.
   * @returns {object} Merged bag.
   */
  function mergeBag(local, remote) {
    if (!remote || typeof remote !== "object") return local;
    // Both sides through the same shapes: the account's is from outside, and
    // this browser's was written back from it (or by another project on the
    // same origin), so a bad copy here is repaired by the next write too.
    const a = normalizeBag(local);
    const b = normalizeBag(remote);
    return {
      v: 1,
      profileId: local.profileId,
      savedAt: new Date().toISOString(),
      progress: mergeProgress(a.progress, b.progress),
      weekPlan: mergeWeekPlan(a.weekPlan, b.weekPlan),
      reviews: mergeLog(a.reviews, b.reviews, 40),
      holdLogs: mergeLog(a.holdLogs, b.holdLogs, 100),
      // Not the bag's own savedAt: that is "now" on whichever device is
      // syncing, so this device's goal always won and never came down.
      goals: newerSetting(a.goals, b.goals, isDefaultGoals),
      achievements: { ...b.achievements, ...a.achievements },
      days: global.VTDays?.merge ? global.VTDays.merge(a.days, b.days) : a.days || b.days,
      loop: global.VTLoop?.merge ? global.VTLoop.merge(a.loop, b.loop) : a.loop || b.loop,
      // A check is never edited once kept: the two lists' union, by its id
      pitchChecks: mergeChecks(a.pitchChecks, b.pitchChecks)
    };
  }

  /**
   * Read one profile's bag, stamped with when this copy was made.
   * @param {string} profileId Whose bag.
   * @returns {object} Sync bag.
   */
  function localBag(profileId) {
    const bag = ownBag(profileId);
    return { ...bag, savedAt: new Date().toISOString() };
  }

  /**
   * One profile's bag on this browser, its day ledger read as this device's
   * own copy (VTDays.own): rows an older build left with no plan take the one
   * this device kept, as its first read would give them, whether a read, a
   * sync or a handover comes first after the upgrade (QA-99 round 6, M2).
   * Every merge and split of this browser's bags starts here.
   * @param {string} profileId Whose bag.
   * @returns {object} Sync bag.
   */
  function ownBag(profileId) {
    return ownDays(global.VTStorage.readSyncBag(profileId));
  }

  /** A bag of this browser's with its day ledger read as its own (ownBag). */
  function ownDays(bag) {
    return global.VTDays?.own ? { ...bag, days: global.VTDays.own(bag.days) } : bag;
  }

  /**
   * Record the account a write was for as this browser's owner, once the
   * account took it. That is the account of the session the write went out
   * as, and only while that session is still the one here: one that left
   * while the write was out says nothing about whoever signed in after it.
   * If /v1/me has not answered yet, ask it, and record the answer under the
   * same condition.
   * @param {string|null} token The session the write went out as.
   */
  function noteOwner(token) {
    if (sessionMoved(token)) return;
    const me = accountId();
    if (me) writeOwner(me);
    else ownerOnceKnown(token);
  }

  /**
   * Ask /v1/me who `token` is, and record that account as the owner if
   * nobody is on record by the answer and `token` is still the session here.
   * @param {string} token The session whose account it is.
   */
  function ownerOnceKnown(token) {
    Promise.resolve(global.VTAccount?.refresh?.())
      .then(() => {
        const id = accountId();
        if (id && !readOwner() && !sessionMoved(token)) writeOwner(id);
      })
      .catch(() => {});
  }

  /**
   * A change made as an account, on a browser whose practice nobody is on
   * record for, is that account's: it is recorded as the owner now, as its
   * first sync would have done. A sign-out before that sync (made on
   * admin.html, which runs none; inside the quiet period; while offline) left
   * the change nobody's, and the next account's first sync of any kind (its
   * sign-in followed, the tab shown again, a new take) sent it into that
   * account as its own (RT3-XT-3). With the owner on record, that sync asks
   * whose it is first (ownerStop), and "Usar solo la de mi cuenta" keeps it
   * here for its account. An owner already on record is never replaced: a
   * change made while the owner question waits is the newcomer's through the
   * handover, not by rewriting whose the rest is. Still open: a change made
   * before /v1/me has answered, in a session that leaves before it does (or
   * offline all page long), stays nobody's, and the next account's sync takes
   * it with the rest.
   * @param {string|null} token The session the change was made under.
   */
  function ownIfNobodys(token) {
    if (!token || readOwner()) return;
    const me = accountId();
    if (me) writeOwner(me);
    else ownerOnceKnown(token);
  }

  /**
   * What a cycle stops on after reading the account's copy, or null to merge it.
   * @param {object} pulled The GET's answer.
   * @param {string} profileId Whose copy.
   * @returns {{ok: false, reason: string}|null} Result.
   */
  function pullStop(pulled, profileId) {
    if (pulled.status === 401) return { ok: false, reason: "signed_out" };
    if (!pulled.ok) {
      // Usually the whole of an offline sync: the read fails before any
      // write is tried. Say so, or the panel keeps "saved" from last time.
      lastError = pulled.offline ? "offline" : "error";
      return { ok: false, reason: lastError };
    }
    // Deleted while the read was out: what came back is nobody's here now.
    if (deleted(profileId)) return { ok: false, reason: "deleted" };
    return null;
  }

  /**
   * Merge the account's copy into this profile's bag and keep the result here.
   * @param {string} profileId Whose bag.
   * @param {object} pulled The GET's answer.
   * @returns {{serverRev: number, seen: number, merged: object}} The revision
   *   read, the local version merged, and what to push.
   */
  function mergePulled(profileId, pulled) {
    const serverRev = Number(pulled.data?.rev) || 0;
    const seen = version;
    const local = localBag(profileId);
    const merged = mergeBag(local, pulled.data?.doc || null);

    // Write the merged result locally first: even if the push fails, this
    // device now holds everything both sides knew.
    global.VTStorage.writeSyncBag(merged, profileId);
    if (recordOf(merged) !== recordOf(local)) dataChanged(profileId);
    return { serverRev, seen, merged };
  }

  /**
   * The account took the write: remember the revision and what it holds.
   * @param {string} profileId Whose bag.
   * @param {object} pushed The PUT's answer.
   * @param {{serverRev: number, seen: number, merged: object}} step What mergePulled() returned.
   * @param {string|null} token The session the write went out as.
   * @returns {{ok: true, rev: number|null}} Result.
   */
  function pushAccepted(profileId, pushed, { serverRev, seen, merged }, token) {
    noteOwner(token);
    writeRev(profileId, Number(pushed.data?.rev) || serverRev + 1);
    confirmed.set(profileId, { rev: Number(pushed.data?.rev) || serverRev + 1, doc: merged });
    pushedAt.set(profileId, Math.max(pushedAt.get(profileId) || 0, seen));
    lastError = null;
    refusedReason = null;
    lastSyncedAt = new Date().toISOString();
    emit();
    return { ok: true, rev: Number(pushed.data?.rev) || null };
  }

  /**
   * The account did not take the write: the result, or null when somebody else
   * wrote first and the cycle merges again.
   * @param {object} pushed The PUT's answer.
   * @returns {{ok: false, reason: string}|null} Result.
   */
  function pushFailed(pushed) {
    if (pushed.status === 401) return { ok: false, reason: "signed_out" };
    if (pushed.status === 409) return null; // somebody else wrote; merge again
    if (pushed.status === 413) {
      lastError = "too_large";
      emit();
      return { ok: false, reason: "too_large" };
    }
    if (pushed.status === 400) {
      // Turned down for what it is (a fourth profile on the account), not
      // for when it was sent: the same write would be turned down again.
      lastError = "refused";
      refusedReason = pushed.data?.reason || null;
      emit();
      return { ok: false, reason: "refused" };
    }
    lastError = pushed.offline ? "offline" : "error";
    emit();
    return { ok: false, reason: lastError };
  }

  /**
   * Whose practice this is comes first: nothing of another account's is read
   * into, merged with or sent to this one until somebody chooses.
   * @param {string} token The session the cycle runs as.
   * @returns {Promise<{ok: false, reason: string}|null>} What the cycle stops on, or null to go on.
   */
  async function ownerStop(token) {
    let who = ownerState();
    if (who.state === "unknown") {
      const me = await global.VTAccount.refresh();
      if (sessionMoved(token)) return sessionGone();
      who = ownerState();
      if (who.state === "unknown") {
        lastError = me && me.reason === "offline" ? "offline" : "error";
        return { ok: false, reason: lastError };
      }
    }
    if (who.state === "other") return { ok: false, reason: "other_owner" };
    if (who.me) {
      writeOwner(who.me);
      restoreAside(who.me);
      // A handover from this very account is one nobody is waiting on: its
      // newcomer left on a page that could not say so (admin.html).
      if (readHandover()?.owner === who.me) writeHandover(null);
    }
    return null;
  }

  /**
   * Read the account's copy of one profile, as one session.
   * @param {string} profileId Whose copy.
   * @param {string} token The session to read as.
   * @returns {Promise<object>} The GET's answer.
   */
  function readAccount(profileId, token) {
    return global.VTAccount.request(
      "GET",
      `/v1/me/progress?profileId=${encodeURIComponent(profileId)}`,
      null,
      { timeoutMs: REQUEST_TIMEOUT_MS, token }
    );
  }

  /**
   * The read-merge-write cycle itself, as one session from end to end.
   *
   * The server's `409` is the whole concurrency story: it means the stored
   * revision moved while we were thinking, so we take its copy, merge, and try
   * again rather than overwriting somebody's evening.
   *
   * Each request goes out as the session the cycle started as, and after each
   * one the cycle stops if that session has gone. A request that took the
   * session current when it was sent wrote one account's practice into the
   * next account signed in on this browser, over that account's own copy when
   * the two revisions happened to match (RES-1).
   *
   * @param {string} profileId Profile to sync.
   * @param {string} token The session the cycle runs as.
   * @returns {Promise<{ok: boolean, reason?: string, rev?: number}>} Result.
   */
  async function runCycle(profileId, token) {
    const stop = await ownerStop(token);
    if (stop) return stop;
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
      const pulled = await readAccount(profileId, token);
      if (sessionMoved(token)) return sessionGone();
      const halt = pullStop(pulled, profileId);
      if (halt) return halt;

      const step = mergePulled(profileId, pulled);
      const pushed = await global.VTAccount.request(
        "PUT",
        "/v1/me/progress",
        { profileId, doc: step.merged, baseRev: step.serverRev },
        { timeoutMs: REQUEST_TIMEOUT_MS, token }
      );
      // The write went to the account that made it; whoever is here now is not told it was theirs.
      if (sessionMoved(token)) return sessionGone();
      if (pushed.ok) return pushAccepted(profileId, pushed, step, token);
      const failed = pushFailed(pushed);
      if (failed) return failed;
    }
    lastError = "conflict";
    emit();
    return { ok: false, reason: "conflict" };
  }

  /**
   * A cycle that threw (a merge meeting a shape it did not expect) failed like
   * any other: the panel stops saying "saved" and the retry is armed. It used
   * to reject past every caller, and the panel kept its last "saved" (RES-4).
   * @param {unknown} err What was thrown.
   * @returns {{ok: false, reason: "error"}} Result.
   */
  function cycleThrew(err) {
    console.warn(err);
    lastError = "error";
    return { ok: false, reason: "error" };
  }

  /**
   * Run one read-merge-write cycle for one profile.
   *
   * The cycle reads and writes the profile it started for, by name. Following
   * the active profile instead mixed two people's practice when the learner
   * switched profile while the request was out. It reads and writes as the
   * session it started as, for the same reason (see runCycle).
   *
   * @param {string} [id] Profile to sync; the active one when omitted.
   * @returns {Promise<{ok: boolean, reason?: string, rev?: number}>} Result.
   */
  async function syncNow(id) {
    const profileId = id || global.VTStorage.getActiveProfileId();
    // One cycle at a time: one for another profile waits for the one in flight
    // to finish. A second ask for the same profile shares it, unless something
    // was written after it read the bag. That write is not in what it pushes,
    // and this ask is the write's own timer running out (or the hidden-tab
    // flush that cancelled it), so nothing else would ask again: go round once
    // more for it. Nor is it shared when it ran as a session that has since
    // gone: what it did was for the account that left.
    while (running) {
      const cycle = running;
      const sharedAs = runningFor === profileId ? runningAs : undefined;
      const result = await cycle;
      if (sharedAs === sessionToken() && !(result && result.ok && unpushed(profileId))) return cycle;
    }
    if (!isAvailable()) return { ok: false, reason: "signed_out" };
    // A profile deleted while this waited has nothing left to sync, and its bag
    // written back would leave keys behind that no profile owns.
    if (deleted(profileId)) return { ok: false, reason: "deleted" };

    // Every change up to here can be in what this cycle sends; one made while
    // it is out may not be (see standingRefusal).
    const before = version;
    const token = sessionToken();
    runningFor = profileId;
    runningAs = token;
    running = runCycle(profileId, token).catch(cycleThrew);

    let result = null;
    try {
      result = await running;
      return result;
    } finally {
      running = null;
      runningFor = null;
      runningAs = null;
      noteRefusal(profileId, result, before);
      retryIfFailed(result);
      // The emits above run while `running` is still set, so every listener
      // was last told "syncing" and the account panel said "Guardando…" after
      // the save had finished. Tell them once more, now that it has.
      emit();
    }
  }

  /**
   * After a failed cycle, try again later, waiting longer each time it fails.
   * The panel promises exactly this ("Lo intentaremos de nuevo"). A change
   * already waiting to be pushed keeps its own, sooner, timer.
   * @param {{ok: boolean, reason?: string}|null} result The cycle's result.
   * @returns {void}
   */
  function retryIfFailed(result) {
    if (result && result.ok) {
      failures = 0;
      return;
    }
    if (result && !RETRYABLE.has(result.reason)) return;
    failures += 1;
    if (!timer) schedule(RETRY_MS[Math.min(failures, RETRY_MS.length) - 1]);
  }

  /**
   * Ask for a sync once the practising has settled down.
   * Called on every write of synced data (see the listener below): the timer
   * collapses a burst into one write, which matters on a free-tier database.
   * @param {number} [delayMs] How long to wait; the quiet period by default.
   * @returns {void}
   */
  function schedule(delayMs = DEBOUNCE_MS) {
    if (!isAvailable()) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      syncScheduled().catch(() => {
        /* reported through getStatus */
      });
    }, delayMs);
  }

  /**
   * The active profile, then any other profile still holding changes: a take
   * saved just before the learner switched profile is pushed for its owner.
   * A failure that belongs to one profile (a write turned down, a bag too
   * large) does not keep the others back; only one every profile would meet
   * alike, offline or signed out, ends the round. A profile that did go up
   * after one that failed does not make the panel say all is saved.
   * A profile whose write was turned down and has not changed since is not
   * sent again: it would be turned down again. It still counts as not saved,
   * and the panel goes on saying why.
   * @returns {Promise<void>}
   */
  async function syncScheduled() {
    const asked = sessionToken();
    try {
      await syncRound();
    } finally {
      // The first read after a sign-in has had its answer, whatever it was.
      if (fetchingFor && fetchingFor === asked) {
        fetchingFor = null;
        emit();
      }
    }
  }

  /** One round of syncScheduled(): the active profile, then the others with changes. */
  async function syncRound() {
    const active = global.VTStorage.getActiveProfileId();
    let failed = null;
    for (const id of [active, ...otherUnpushed(active)]) {
      // Deleted while an earlier profile synced.
      if (deleted(id)) continue;
      const res = standingRefusal(id) ? { ok: false, reason: "refused" } : await syncNow(id);
      if (res.ok || res.reason === "deleted") continue;
      if (STOPS_ALL.has(res.reason)) return;
      // Waiting for the owner question is not a failed save: the panel asks it.
      if (res.reason === "other_owner") continue;
      failed = failed || { reason: res.reason, id };
    }
    if (failed && !lastError) {
      lastError = failed.reason;
      // A profile that went up later in the round cleared why; it still holds.
      refusedReason = failed.reason === "refused" ? refusals.get(failed.id)?.reason || null : null;
      emit();
    }
  }

  /**
   * Push what is waiting now, because the page may not be here in 8 seconds.
   *
   * Hidden (a phone locking, another tab): the page usually lives on a little,
   * so the whole read-merge-write cycle starts at once instead of after the
   * quiet period. Closing: there is no time to read first, so each profile
   * with changes the account has not had goes up in one request the browser
   * finishes on its own, written on top of the revision this page last saw and
   * merged with the copy the account held at it. While that revision stands,
   * that copy is what a read would bring back, so anything removed here since
   * (progress cleared from the admin panel) is merged back, not wiped from the
   * account. If anyone else wrote since, the server refuses it and nothing is
   * lost: the changes are still here, and the next visit's sync merges them.
   *
   * @param {{unloading?: boolean}} [opts] Whether the page is going away.
   * @returns {Promise<void>|void} When not unloading, settles once what was
   *   waiting has been tried.
   */
  function flush(opts) {
    if (!isAvailable()) return Promise.resolve();
    if (!(opts && opts.unloading)) {
      // Signing out waits on this, so the last changes reach the account that
      // made them before the session is gone.
      if (!timer) return running ? running.then(() => {}, () => {}) : Promise.resolve();
      clearTimeout(timer);
      timer = null;
      return syncScheduled().catch(() => {
        /* reported through getStatus */
      });
    }
    // The closing write asks whose the practice is, as every other write does:
    // another tab may have signed in someone else, whose record this now is,
    // before this page heard of it (QA-76).
    if (ownerState().state !== "mine") return;
    const active = global.VTStorage.getActiveProfileId();
    for (const profileId of [active, ...otherUnpushed(active)]) {
      const last = confirmed.get(profileId);
      if (!unpushed(profileId) || !last) continue;
      const body = { profileId, doc: mergeBag(localBag(profileId), last.doc), baseRev: last.rev };
      let bytes = Infinity;
      try {
        bytes = new Blob([JSON.stringify(body)]).size;
      } catch {
        bytes = Infinity;
      }
      if (bytes > KEEPALIVE_MAX_BYTES) continue;
      // Not sent twice on the same base if the page closes again after a
      // back-forward cache brought it back.
      confirmed.delete(profileId);
      const seen = version;
      global.VTAccount.request("PUT", "/v1/me/progress", body, { keepalive: true })
        .then((res) => {
          // Only read when the page was kept after all.
          if (!res.ok) return;
          const rev = Number(res.data?.rev) || body.baseRev + 1;
          writeRev(profileId, rev);
          confirmed.set(profileId, { rev, doc: body.doc });
          pushedAt.set(profileId, Math.max(pushedAt.get(profileId) || 0, seen));
        })
        .catch(() => {});
    }
  }

  /**
   * Current sync status, synchronously.
   * @returns {{available: boolean, syncing: boolean, lastSyncedAt: string|null,
   *            lastError: string|null, refusedReason: string|null, rev: number,
   *            otherOwner: boolean, handoverWaiting: boolean, pending: boolean,
   *            fetching: boolean}} Status.
   *            `otherOwner`: this browser holds another account's practice and
   *            the one signed in has to choose. `handoverWaiting`: that, or
   *            the account's id is not known yet and a handover is on record
   *            for the owner on file and this sign-in (see ownerFlags). `pending`: something written on
   *            this page has not reached the account yet (FLOW-6). `fetching`:
   *            just signed in, and the account has not been read yet (FLOW-7).
   */
  function getStatus() {
    const who = ownerFlags();
    let rev = 0;
    try {
      // A revision on file is only this account's if this account synced here.
      const owner = readOwner();
      if (!owner || owner === accountId()) rev = revFor(global.VTStorage.getActiveProfileId());
    } catch {
      rev = 0;
    }
    return {
      available: isAvailable(),
      syncing: !!running,
      lastSyncedAt,
      lastError,
      refusedReason,
      rev,
      otherOwner: who.other,
      handoverWaiting: who.waiting,
      pending: hasUnpushed(),
      fetching: !!fetchingFor && fetchingFor === sessionToken()
    };
  }

  /** Whether any profile on this browser holds a change the account has not had. */
  function hasUnpushed() {
    try {
      const active = global.VTStorage.getActiveProfileId();
      return unpushed(active) || otherUnpushed(active).length > 0;
    } catch {
      return false;
    }
  }

  /**
   * Forget what this page knew about the account that was signed in: its
   * revisions and copies, why it failed, what it turned down.
   * @param {string|null} leaving The session that left, if this page knew one.
   */
  function forgetAccount(leaving) {
    setAsideLeaver(leaving);
    writeHandover(null);
    forgetMemory();
  }

  /** This page's memory of the account that was signed in, and nothing shared. */
  function forgetMemory() {
    confirmed.clear();
    // "Guardado en tu cuenta" was about the account that just left.
    lastError = null;
    refusedReason = null;
    // What that account turned down says nothing about the next one's.
    refusals.clear();
    lastSyncedAt = null;
    failures = 0;
    fetchingFor = null;
  }

  /**
   * Pull the account's copy over this browser's, discarding local state.
   * Used deliberately from the account panel ("use my saved progress"), never
   * automatically — losing local work should always be somebody's choice.
   * @param {string} [id] Profile to pull; the active one when omitted.
   * @returns {Promise<{ok: boolean, reason?: string}>} Result.
   */
  async function pullOverwrite(id, asToken, keepDuringPull = false) {
    if (!isAvailable()) return { ok: false, reason: "signed_out" };
    // As one session, like a cycle: an answer landing after somebody else
    // signed in is the last account's copy, and kept here with its revision it
    // would arm the closing page's write with that account's base.
    const token = asToken || sessionToken();
    if (sessionMoved(token)) return sessionGone();
    const profileId = id || global.VTStorage.getActiveProfileId();
    const before = JSON.stringify(global.VTStorage.readSyncBag(profileId));
    const pulled = await readAccount(profileId, token);
    if (sessionMoved(token)) return sessionGone();
    if (!pulled.ok) return { ok: false, reason: pulled.offline ? "offline" : "error" };
    if (!pulled.data?.doc) return { ok: false, reason: "empty" };
    if (deleted(profileId)) return { ok: false, reason: "deleted" };
    // Into the profile that asked, even if the learner has switched since.
    installPulledBag(profileId, pulled.data.doc, keepDuringPull ? before : null);
    writeRev(profileId, Number(pulled.data.rev) || 0);
    confirmed.set(profileId, { rev: Number(pulled.data.rev) || 0, doc: pulled.data.doc });
    lastError = null;
    lastSyncedAt = new Date().toISOString();
    dataChanged(profileId);
    emit();
    return { ok: true };
  }

  /** During account handover the old owner's copy is already aside; new local work belongs to this account. */
  function installPulledBag(profileId, doc, before) {
    const current = global.VTStorage.readSyncBag(profileId);
    const changed = before !== null && JSON.stringify(current) !== before;
    // The account's copy comes from outside: its day ledger is read through
    // VTDays.clean as a merge reads it (QA-99 round 3, F10).
    const pulled = global.VTDays?.clean ? { ...doc, days: global.VTDays.clean(doc.days) } : doc;
    global.VTStorage.writeSyncBag(changed ? mergeBag(ownDays(current), doc) : pulled, profileId);
    if (changed) {
      noteChange(profileId);
      schedule();
    } else {
      pushedAt.set(profileId, version);
    }
  }

  /**
   * "Añadir la práctica de este dispositivo a esta cuenta": the account signed
   * in takes this browser's practice as its own, and it syncs as any other.
   * @returns {Promise<{ok: boolean, reason?: string}>} The active profile's sync.
   */
  async function addDeviceToAccount() {
    const me = accountId();
    if (!isAvailable() || !me) return { ok: false, reason: "signed_out" };
    // Asked once, as useAccountOnly is: answered in another window, this press changes nothing.
    if (ownerState().state !== "other") {
      emit();
      return { ok: true, reason: "answered" };
    }
    const token = sessionToken();
    writeOwner(me);
    if (lastError === "other_owner") lastError = null;
    emit();
    const active = global.VTStorage.getActiveProfileId();
    const ids = localProfileIds().filter((id) => id === active || bagHasPractice(global.VTStorage.readSyncBag(id)));
    let first = null;
    for (const id of [active, ...ids.filter((x) => x !== active)]) {
      const res = await syncNow(id);
      if (!first) first = res;
      // Whoever chose is gone: the next account is asked for itself.
      if (sessionMoved(token)) return first.ok ? sessionGone() : first;
    }
    return first || { ok: true };
  }

  /**
   * Store `bags` aside for `owner`, merged with whatever that owner already
   * has aside here.
   * @param {string} owner Whose practice it is.
   * @param {Object<string, object>} bags Profile id to bag.
   * @returns {boolean} Whether it was stored.
   */
  function addAside(owner, bags) {
    const all = { ...bags };
    const list = readAside();
    const prev = list.find((e) => e.owner === owner);
    if (prev) {
      for (const [id, bag] of Object.entries(prev.bags)) all[id] = all[id] ? mergeBag(all[id], bag) : bag;
    }
    const next = list.filter((e) => e.owner !== owner).concat([{ owner, at: new Date().toISOString(), bags: all }]);
    return writeAside(next);
  }

  /**
   * Put this browser's practice from before the handover aside under the
   * account that last synced it, and leave only what was done since in every
   * profile. Nothing is cleared unless the copy put aside was stored.
   *
   * Everything used to go aside, and so the takes the person signed in saved
   * while the question waited vanished from their record and their account,
   * and reached the previous owner's account the next time it signed in here
   * (RES-2). With no handover on record (a sign-in from before this build)
   * everything goes aside, as it did.
   * @param {string} owner The account the practice is put aside for.
   * @param {string[]} ids Every profile on this browser.
   * @param {number} since When this browser stopped being `owner`'s (ms), or 0.
   * @returns {Object<string, object>|null} Per profile, what was kept here, or
   *   null when nothing could be stored (and nothing was cleared).
   */
  function putAside(owner, ids, since) {
    const bags = {};
    const kept = {};
    ids.forEach((id) => {
      const parts = splitBag(ownBag(id), since);
      if (bagHasPractice(parts.before)) bags[id] = parts.before;
      if (bagHasPractice(parts.after)) kept[id] = parts.after;
    });
    if (!addAside(owner, bags)) return null;
    ids.forEach((id) => {
      global.VTStorage.clearProfileData(id);
      if (!kept[id]) {
        pushedAt.set(id, version);
        return;
      }
      global.VTStorage.writeSyncBag(kept[id], id);
      noteChange(id);
    });
    return kept;
  }

  /**
   * The previous owner's part of this browser's practice goes aside for them,
   * split at the handover when there is one on record for them.
   * @param {string} me The account signed in.
   * @param {string[]} ids Every profile on this browser.
   * @returns {Promise<Object<string, object>|null>} What putAside() kept
   *   here; {} when the practice here is nobody else's.
   */
  async function setAsideOwners(me, ids) {
    const owner = readOwner();
    if (!owner || owner === me) return {};
    const h = readHandover();
    const since = h && h.owner === owner ? ms(h.since) : 0;
    const kept = putAside(owner, ids, since);
    // The recordings go with the rest: "ves solo la práctica de tu cuenta"
    // was said while the last owner's takes still played here (RES-7).
    if (kept) await recordingsAside(owner, since ? { to: since } : {});
    return kept;
  }

  /**
   * Somebody who was asked whose this browser's practice is left without
   * answering. What they did here since they signed in goes aside for them,
   * and comes back when they sign in here again; the rest stays here as the
   * previous owner's. Left in place, their takes reached the previous owner's
   * account the next time it signed in here.
   * @param {string|null} leaving The session that left, if this page knew one.
   */
  function setAsideLeaver(leaving) {
    const h = readHandover();
    if (!h || !h.me || readOwner() !== h.owner) return;
    // Somebody else's sign-in, made where sync could not see it, is leaving:
    // what was done here since is not the newcomer's alone.
    if (leaving && !handoverIsFor(h, leaving)) return;
    const theirs = {};
    const rest = {};
    for (const id of localProfileIds()) {
      const parts = splitBag(ownBag(id), ms(h.since));
      if (!bagHasPractice(parts.after)) continue;
      theirs[id] = parts.after;
      rest[id] = parts.before;
    }
    if (!Object.keys(theirs).length || !addAside(h.me, theirs)) return;
    recordingsAside(h.me, { from: ms(h.since) });
    for (const [id, bag] of Object.entries(rest)) {
      global.VTStorage.clearProfileData(id);
      global.VTStorage.writeSyncBag(bag, id);
      dataChanged(id);
    }
  }

  /**
   * "Usar solo la de mi cuenta": this browser's practice is put aside, on this
   * browser, under the account that last synced it, and the signed-in
   * account's own copy is brought down in its place, with whatever this
   * account itself had put aside here merged back in. Nothing is cleared unless
   * the copy put aside was stored first.
   * @returns {Promise<{ok: boolean, reason?: string}>} Result.
   */
  async function useAccountOnly() {
    const me = accountId();
    if (!isAvailable() || !me) return { ok: false, reason: "signed_out" };
    // Asked once: a second window still showing the question, pressed again
    // after the first answer, would pull the account's copy over every profile
    // and lose what was practised since (QA-76).
    if (ownerState().state !== "other") {
      emit();
      return { ok: true, reason: "answered" };
    }
    const token = sessionToken();
    const ids = localProfileIds();
    const kept = await setAsideOwners(me, ids);
    if (sessionMoved(token)) return sessionGone();
    if (!kept) return { ok: false, reason: "storage" };
    writeOwner(me);
    if (lastError === "other_owner") lastError = null;
    const result = await bringAccountDown(me, ids, kept, token);
    if (sessionMoved(token)) return sessionGone();
    await recordingsBack;
    dataChanged(global.VTStorage.getActiveProfileId());
    emit();
    return result;
  }

  /**
   * The account's own copies come down in place of what was set aside, in an
   * order that loses nothing. First every profile with nothing of this
   * account's here takes the account's copy as it is. Then what this account
   * left here earlier comes back, merged into those copies: after the pull,
   * never before, because a pull overwrites and what was left may hold takes
   * that never reached the account. Last, every profile this account
   * practised in since signing in merges with the account's copy and is sent;
   * its cycle would restore what was left, so it may not run before a pull.
   * @param {string} me The account signed in.
   * @param {string[]} ids Every profile on this browser.
   * @param {Object<string, object>} kept What putAside() kept, by profile.
   * @param {string} token The session the answer was given in.
   * @returns {Promise<{ok: boolean, reason?: string}>} The first failure, or ok.
   */
  async function bringAccountDown(me, ids, kept, token) {
    let result = { ok: true };
    const note = (res) => {
      if (!res.ok && res.reason !== "empty" && result.ok) result = res;
    };
    for (const id of ids.filter((x) => !kept[x])) {
      note(await pullOverwrite(id, token, true));
      if (sessionMoved(token)) return sessionGone();
    }
    if (restoreAside(me)) schedule();
    for (const id of ids.filter((x) => kept[x])) {
      note(await syncNow(id));
      if (sessionMoved(token)) return sessionGone();
    }
    return result;
  }

  global.VTSync = {
    syncNow,
    schedule,
    flush,
    pullOverwrite,
    addDeviceToAccount,
    useAccountOnly,
    getStatus,
    onChange,
    onDataChange,
    isAvailable,
    // Exported for the test-suite: these are the whole correctness story.
    mergeBag,
    mergeProgress,
    mergeWeekPlan,
    mergeLog,
    splitBag
  };

  // Anything a sync carries was just written: a take, a day's practice, the
  // plan, a goal. Asking here, once, means no screen has to remember to.
  global.VTStorage?.onSyncedChange?.((profileId) => {
    noteChange(profileId);
    schedule();
    // An open panel stops saying "saved" the moment there is something new.
    emit();
  });

  /** A session this tab took up from another tab, which syncs it: no cycle here until something changes here. */
  let followedQuiet = null;

  if (typeof document !== "undefined" && global.VTAccount?.onChange) {
    seenToken = sessionToken();
    // The plan another tab stored for this session (a trial, a gift, a
    // purchase linked, one ended) is that tab's to sync: it had it from the
    // worker. A round here too collided with its own (RV4-XT-1).
    const exceptFollowedPlan = (fn) => (state, how) => {
      if (!how?.followedPlan) fn(state, how);
    };
    global.VTAccount.onChange(exceptFollowedPlan((state, how) => {
      const token = state.signedIn ? sessionToken() : null;
      // Taken up from another tab's sign-in or sign-out: that tab noted the
      // handover, set aside whoever left and syncs. This one forgets what it
      // knew and goes on as a page loaded now would; rewriting the shared
      // records here sent a newcomer's takes to the last owner (QA-76).
      if (how?.followed) {
        if (token !== seenToken) forgetMemory();
        // What was saved here while nobody was signed in is this tab's to
        // send: the tab that signed in sends its own changes and the active
        // profile, not another profile this one practised in, and this tab's
        // panel said "not in your account yet" for good (XT-4). Once, after
        // the quiet period, so the signing tab's first read goes first; and
        // only from signed out. A change made here as the last account is not
        // the newcomer's: its account went on record as the owner when it was
        // made (ownIfNobodys, which says what is still open), so ownerStop
        // asks whose it is before any of it goes (RT3-XT-3).
        const fromSignedOut = !seenToken;
        seenToken = token;
        // Nor does it sync on the account's answer that follows: the tab that
        // signed in does, and every open tab syncing at once collided (409s,
        // "not saved") and wrote the same revision once per tab.
        followedQuiet = token;
        if (token && fromSignedOut && hasUnpushed()) schedule();
        emit();
        return;
      }
      // Signed out, or somebody else signed in, here.
      if (token !== seenToken) {
        forgetAccount(seenToken);
        followedQuiet = null;
      }
      const arrived = !!token && token !== seenToken;
      seenToken = token;
      if (arrived) {
        noteHandover();
        // Signing in is the moment a sync is most wanted: read the account
        // now. The quiet period is for batching writes, and making a sign-in
        // wait it out showed a returning learner an empty record (FLOW-7).
        fetchingFor = token;
        schedule(0);
        emit();
      } else if (token && !timer && token !== followedQuiet) {
        schedule();
      }
    }));
    // The account may have answered while this file was still downloading
    // (its check starts as account.js runs): that sign-in was announced
    // before anyone here listened, and the sync it asks for never ran.
    if (global.VTAccount.getState?.().signedIn) schedule();
    // A failed sync need not wait out its retry once the connection is back.
    global.addEventListener?.("online", () => {
      if (lastError) schedule();
    });
    // Whose the practice is, answered in another window: this one stops asking (QA-76).
    global.addEventListener?.("storage", (e) => {
      if (e.key === LS_OWNER || e.key === LS_HANDOVER || e.key === null) emit();
    });
    // A page kept in the back-forward cache heard none of that while it was away.
    global.addEventListener?.("pageshow", (e) => {
      if (e.persisted) emit();
    });
  }
})(window);
