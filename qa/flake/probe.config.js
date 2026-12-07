// Temporary: the CI probes of qa/flake/targets.json ("config": "qa/flake/probe.config.js"). They are
// *.probe.js, so the PR gate's projects (default testMatch: *.spec.js) never run them.
const path = require("node:path");
const base = require("../../playwright.config.js");

const root = path.resolve(__dirname, "../..");
module.exports = {
  ...base,
  testDir: path.join(root, "tests/flake-probes"),
  testMatch: /\.probe\.js$/,
  projects: base.projects.map(({ testMatch, testIgnore, ...p }) => ({ ...p, testMatch: /\.probe\.js$/ })),
  reporter: [["list"]],
  webServer: { ...base.webServer, cwd: root }
};
