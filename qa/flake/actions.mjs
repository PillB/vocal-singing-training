/**
 * What the flake tools share about GitHub Actions: which job and run conclusions are red, and a small
 * REST client (qa/flake/nightly.mjs, qa/flake/unstarted.mjs).
 */

/** A run or job that ended any of these ways checked less than it should have: red. */
export const RED = new Set(["failure", "cancelled", "timed_out", "startup_failure"]);

/** GitHub's REST API with a token: get, post, patch; a path's `{repo}` is the repository. */
export function github(token, repo, base = process.env.GITHUB_API_URL || "https://api.github.com") {
  const call = async (method, p, body) => {
    const response = await fetch(`${base}/${p.replace("{repo}", repo)}`, {
      method,
      headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(60000)
    });
    if (!response.ok) throw Object.assign(new Error(`github: HTTP ${response.status} for ${method} ${p}`), { status: response.status });
    const text = await response.text();
    if (p.endsWith("/logs")) return text;
    // A re-run asked for answers 201 with no body: that is a success, not a parse error.
    return text ? JSON.parse(text) : null;
  };
  return { get: (p) => call("GET", p), post: (p, b) => call("POST", p, b), patch: (p, b) => call("PATCH", p, b) };
}

/**
 * Jobs a page. GitHub allows 100, but it ends a request it takes more than 10 s to answer ("Server Error") and
 * advises fewer a page (docs.github.com/en/rest/using-the-rest-api/troubleshooting-the-rest-api). A re-run's
 * attempt that copies 79 finished jobs answered 502 to every page of 80 or 100 and 200 to pages of 60 or fewer
 * (run 49601729797, attempt 2, 2026-12-15). GitHub's own default, 30, keeps a page well under that.
 */
export const JOBS_PER_PAGE = 30;

/** Every job a jobs endpoint lists, page by page: a night runs about 80. */
export async function allJobs(gh, p) {
  const jobs = [];
  for (let page = 1; ; page++) {
    const got = await gh.get(`${p}${p.includes("?") ? "&" : "?"}per_page=${JOBS_PER_PAGE}&page=${page}`);
    jobs.push(...got.jobs);
    if (got.jobs.length < JOBS_PER_PAGE || jobs.length >= (got.total_count ?? Infinity)) return jobs;
  }
}
