/**
 * Lima dates and the answer deadline of the Libro de Reclamaciones.
 *
 * A Hoja de Reclamación is dated in the consumer's and the provider's own
 * time, which is Peru's: UTC-5 all year (Peru has kept no daylight saving time
 * since 1994), so a fixed offset is exact and needs no time-zone database. A
 * complaint filed at 22:00 in Lima on 31 December is a complaint of that year,
 * although it is already 1 January in UTC.
 *
 * The deadline is 15 business days, improrrogable (Ley 29571 art. 24.1 as
 * amended by Ley 31435; DS 011-2011-PCM art. 6 as amended by DS 101-2022-PCM),
 * counted from the business day after filing, as Peruvian deadlines are.
 *
 * **It is counted on weekdays only, and that is a deliberate choice, not an
 * omission.** A national holiday is not a business day, so leaving holidays out
 * of the count can only ever make the date here EARLIER than the legal one,
 * never later. The opposite mistake — a holiday list with one wrong entry, or
 * a holiday the government moves or adds by decree — would make it later, and
 * a provider who answers on a date that is one day late has committed the
 * infraction (DS 032-2021-PCM, Cuadro 3, no. 11). So the cost of this choice is
 * at most a few days of the provider's own time around holidays, and the
 * benefit is a deadline that cannot be wrong in the direction that matters and
 * cannot drift when the holiday law changes.
 */

"use strict";

/** Peru's offset from UTC, in seconds. */
export const LIMA_OFFSET_SECONDS = -5 * 3600;

/** Business days a provider has to answer. */
export const ANSWER_BUSINESS_DAYS = 15;

const DAY_MS = 86400000;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Two digits. */
function pad(n) {
  return String(n).padStart(2, "0");
}

/**
 * The wall clock in Lima at a moment.
 * @param {number} at Unix seconds.
 * @returns {{year: number, month: number, day: number, hour: number, minute: number}} Lima time.
 */
export function limaParts(at) {
  const d = new Date((Math.floor(at) + LIMA_OFFSET_SECONDS) * 1000);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes()
  };
}

/**
 * The Lima calendar date of a moment, as YYYY-MM-DD.
 * @param {number} at Unix seconds.
 * @returns {string} Date.
 */
export function limaDate(at) {
  const p = limaParts(at);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

/**
 * The Lima date and time of a moment, as YYYY-MM-DD HH:MM.
 * @param {number} at Unix seconds.
 * @returns {string} Date and time.
 */
export function limaDateTime(at) {
  const p = limaParts(at);
  return `${limaDate(at)} ${pad(p.hour)}:${pad(p.minute)}`;
}

/**
 * A YYYY-MM-DD date as milliseconds at UTC midnight, or NaN when it is not a
 * real calendar date (2026-02-30 is refused, not rolled into March).
 * @param {string} iso Date.
 * @returns {number} Milliseconds, or NaN.
 */
export function isoDateMs(iso) {
  const match = ISO_DATE.exec(String(iso || ""));
  if (!match) {
    return Number.NaN;
  }
  const ms = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return new Date(ms).toISOString().slice(0, 10) === iso ? ms : Number.NaN;
}

/** Whether a UTC-midnight timestamp falls on a Saturday or Sunday. */
function isWeekend(ms) {
  const weekday = new Date(ms).getUTCDay();
  return weekday === 0 || weekday === 6;
}

/**
 * The date `count` weekdays after `iso`, not counting `iso` itself.
 * @param {string} iso Start date, YYYY-MM-DD.
 * @param {number} count Weekdays to add (0 or more).
 * @returns {string} YYYY-MM-DD.
 */
export function addWeekdays(iso, count) {
  let ms = isoDateMs(iso);
  if (!Number.isFinite(ms)) {
    throw new RangeError(`not a date: ${iso}`);
  }
  let left = Math.max(0, Math.floor(count));
  while (left > 0) {
    ms += DAY_MS;
    if (!isWeekend(ms)) {
      left -= 1;
    }
  }
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * The answer deadline for a complaint filed at `at`: 15 weekdays after the
 * Lima filing date (see the module comment for why weekdays only).
 * @param {number} at Unix seconds of filing.
 * @returns {string} YYYY-MM-DD.
 */
export function answerDueDate(at) {
  return addWeekdays(limaDate(at), ANSWER_BUSINESS_DAYS);
}

/**
 * Weekdays left from `today` until `due`: 0 on the due date itself, negative
 * once it has passed (-1 the weekday after), counted as `addWeekdays` counts.
 * @param {string} today YYYY-MM-DD.
 * @param {string} due YYYY-MM-DD.
 * @returns {number} Weekdays left.
 */
export function weekdaysLeft(today, due) {
  const from = isoDateMs(today);
  const to = isoDateMs(due);
  if (!Number.isFinite(from) || !Number.isFinite(to)) {
    return Number.NaN;
  }
  const sign = to >= from ? 1 : -1;
  let n = 0;
  for (let ms = from; ms !== to; ms += sign * DAY_MS) {
    const next = ms + sign * DAY_MS;
    // Going forward a weekday arrived at counts; going back, a weekday left behind.
    if (!isWeekend(sign > 0 ? next : ms)) {
      n += sign;
    }
  }
  return n;
}
