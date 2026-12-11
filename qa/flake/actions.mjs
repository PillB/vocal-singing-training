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
    return p.endsWith("/logs") ? response.text() : response.json();
  };
  return { get: (p) => call("GET", p), post: (p, b) => call("POST", p, b), patch: (p, b) => call("PATCH", p, b) };
}
