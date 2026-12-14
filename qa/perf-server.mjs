/**
 * The static server the first-load budget measures against (qa/perf-budget.mjs).
 *
 * It serves the tree the way GitHub Pages does in the ways that move a cold
 * load's timing, and no further:
 *
 * - HTTP/2. Pages (Fastly) speaks h2, so a page's requests share one
 *   connection. The test suite's server (python3 -m http.server) is HTTP/1.1,
 *   where Chromium opens six connections per host and queues the rest: under
 *   the throttled latency below, the 57 scripts of the unbundled page waited
 *   in rounds of six, 11.5 s to ready against 8.9 s over h2 on the same bytes
 *   (measured 2026-12-01, 3 runs each). A budget measured over HTTP/1.1 would
 *   reward fewer requests for a reason production does not have.
 * - gzip. Pages compresses text with gzip and never brotli (checked on the
 *   live site: content-encoding: gzip for Accept-Encoding: br, gzip), so the
 *   bytes throttled are the bytes a visitor receives. Python's server sends
 *   none, which would make every byte count three times over.
 * - Cache-Control: max-age=600, as Pages sends. Each measured load starts with
 *   an empty cache anyway (qa/perf-budget.mjs disables it).
 *
 * Browsers refuse h2 without TLS, so the server needs a certificate. It makes
 * a throwaway one for 127.0.0.1 with the openssl CLI (present on the CI image
 * and on macOS) into a temporary folder: no key is committed, and a machine
 * without openssl fails here, by name, rather than measuring over HTTP/1.1.
 */
import { createSecureServer } from "node:http2";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";

export const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".woff2": "font/woff2"
};
// What Pages compresses: text, never media that is compressed already
const COMPRESSIBLE = /\.(?:html|js|mjs|css|json|svg|txt|xml)$/;

/** A one-day self-signed certificate for 127.0.0.1, made with openssl in a temporary folder. */
export function throwawayCertificate() {
  const dir = mkdtempSync(path.join(tmpdir(), "vt-perf-cert-"));
  try {
    execFileSync("openssl", [
      "req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes",
      "-keyout", path.join(dir, "key.pem"), "-out", path.join(dir, "cert.pem"),
      "-days", "1", "-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1"
    ], { stdio: "pipe" });
    return { key: readFileSync(path.join(dir, "key.pem")), cert: readFileSync(path.join(dir, "cert.pem")) };
  } catch (e) {
    throw new Error(`qa/perf-server.mjs needs the openssl CLI to make a certificate for HTTP/2 (${e.message.split("\n")[0]})`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * The file a request path names under `root`, or null: a folder serves its
 * index.html, and a path that climbs out of `root` (../, an encoded %2e%2e)
 * names nothing.
 */
export function resolveRequest(root, requestPath) {
  let rel;
  try {
    rel = decodeURIComponent(new URL(requestPath, "https://127.0.0.1").pathname);
  } catch {
    return null;
  }
  if (rel.endsWith("/")) rel += "index.html";
  const file = path.resolve(root, "." + rel);
  if (file !== root && !file.startsWith(root + path.sep)) return null;
  try {
    return statSync(file).isFile() ? file : null;
  } catch {
    return null;
  }
}

/** The status, headers and body the server answers `requestPath` with. */
export function respond(root, requestPath, acceptEncoding = "") {
  const file = resolveRequest(root, requestPath);
  if (!file) return { status: 404, headers: { "content-type": "text/plain" }, body: Buffer.from("not found") };
  const ext = path.extname(file).toLowerCase();
  const raw = readFileSync(file);
  const gzip = COMPRESSIBLE.test(ext) && /\bgzip\b/.test(acceptEncoding);
  const body = gzip ? gzipSync(raw, { level: 6 }) : raw;
  const headers = { "content-type": TYPES[ext] || "application/octet-stream", "cache-control": "max-age=600", "content-length": body.length };
  if (gzip) Object.assign(headers, { "content-encoding": "gzip", vary: "Accept-Encoding" });
  return { status: 200, headers, body };
}

/** Serve `root` over HTTP/2 + TLS on 127.0.0.1; resolves to { url, close }. */
export function startPerfServer({ root, port = 0 } = {}) {
  const base = path.resolve(root);
  const server = createSecureServer({ ...throwawayCertificate(), allowHTTP1: true });
  // An h2 server's close() waits for every session to end, and a browser keeps
  // its session open: each is destroyed on close, so the run always exits
  const sessions = new Set();
  server.on("session", (s) => {
    sessions.add(s);
    s.on("close", () => sessions.delete(s));
  });
  server.on("request", (req, res) => {
    const out = respond(base, req.url, req.headers["accept-encoding"] || "");
    res.writeHead(out.status, out.headers);
    res.end(out.body);
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      const { port: bound } = server.address();
      const close = () =>
        new Promise((done) => {
          server.close(() => done());
          for (const s of sessions) s.destroy();
        });
      resolve({ url: `https://127.0.0.1:${bound}/`, close });
    });
  });
}
