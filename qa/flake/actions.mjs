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
    if (!response.ok) throw new Error(`github: HTTP ${response.status} for ${method} ${p}`);
    const text = await response.text();
    if (p.endsWith("/logs")) return text;
    // A re-run asked for answers 201 with no body: that is a success, not a parse error.
    return text ? JSON.parse(text) : null;
  };
  return { get: (p) => call("GET", p), post: (p, b) => call("POST", p, b), patch: (p, b) => call("PATCH", p, b) };
}

/** Every job a jobs endpoint lists, page by page: GitHub gives at most 100 a page, and a night runs about 75. */
export async function allJobs(gh, p) {
  const jobs = [];
  for (let page = 1; ; page++) {
    const got = await gh.get(`${p}${p.includes("?") ? "&" : "?"}per_page=100&page=${page}`);
    jobs.push(...got.jobs);
    if (got.jobs.length < 100 || jobs.length >= (got.total_count ?? Infinity)) return jobs;
  }
}
