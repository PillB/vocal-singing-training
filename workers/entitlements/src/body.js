/**
 * Request bodies read under a cap, for every route that takes one.
 *
 * `request.arrayBuffer()` buffers the whole stream before its size can be
 * compared, and a chunked upload carries no Content-Length for the header
 * check to refuse. So an anonymous route could be made to hold tens of
 * megabytes in an isolate's 128 MB before saying "too large" (red-team round
 * 2026-12-17, test/body-stream-cap.test.mjs). This reads chunk by chunk and
 * cancels the stream once the cap is passed.
 */

/**
 * The Content-Length a request declares, or NaN when it declares none.
 * @param {Request} request Incoming request.
 * @returns {number} Declared length.
 */
function declaredLength(request) {
  return Number.parseInt(request.headers.get("content-length") || "", 10);
}

/**
 * Join chunks into one array of `total` bytes.
 * @param {Uint8Array[]} chunks Chunks in order.
 * @param {number} total Their summed length.
 * @returns {Uint8Array} Joined bytes.
 */
function joinChunks(chunks, total) {
  const out = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.byteLength;
  }
  return out;
}

/**
 * Pull chunks until the stream ends or passes the cap.
 * @param {ReadableStreamDefaultReader} reader Body reader.
 * @param {number} cap Most bytes accepted.
 * @returns {Promise<{chunks: Uint8Array[], total: number, over: boolean}>} What was read.
 */
async function pullUnderCap(reader, cap) {
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      return { chunks, total, over: false };
    }
    const chunk = value instanceof Uint8Array ? value : new Uint8Array(value);
    total += chunk.byteLength;
    if (total > cap) {
      return { chunks, total, over: true };
    }
    chunks.push(chunk);
  }
}

/**
 * Read a request's body, refusing it once it passes `cap` bytes: by its
 * declared Content-Length before any read, else as the bytes arrive, so no
 * more than the cap and one chunk is ever held. The stream is cancelled on
 * refusal. A stream that fails midway (the client went away) is bad_request.
 * @param {Request} request Incoming request.
 * @param {number} cap Most bytes accepted.
 * @returns {Promise<{ok: true, bytes: Uint8Array}|{ok: false, reason: string}>} Bytes or refusal.
 */
export async function readCappedBytes(request, cap) {
  const declared = declaredLength(request);
  if (Number.isFinite(declared) && declared > cap) {
    return { ok: false, reason: "body_too_large" };
  }
  if (!request.body) {
    return { ok: true, bytes: new Uint8Array(0) };
  }
  const reader = request.body.getReader();
  let read;
  try {
    read = await pullUnderCap(reader, cap);
  } catch {
    return { ok: false, reason: "bad_request" };
  }
  if (read.over) {
    // Best effort: a stream that is already erroring has nothing left to stop.
    await reader.cancel().catch(() => {});
    return { ok: false, reason: "body_too_large" };
  }
  return { ok: true, bytes: joinChunks(read.chunks, read.total) };
}

/**
 * The capped body parsed as JSON, or why not: body_too_large, or bad_request
 * for a broken stream or text that does not parse. An empty body parses to
 * `emptyAs` when one is given, else it is bad_request.
 * @param {Request} request Incoming request.
 * @param {number} cap Most bytes accepted.
 * @param {{emptyAs?: *}} [options] What an empty body stands for.
 * @returns {Promise<{ok: true, body: *}|{ok: false, reason: string}>} Parsed body or refusal.
 */
export async function readCappedJson(request, cap, options) {
  const read = await readCappedBytes(request, cap);
  if (!read.ok) {
    return read;
  }
  if (!read.bytes.byteLength && options && "emptyAs" in options) {
    return { ok: true, body: options.emptyAs };
  }
  try {
    return { ok: true, body: JSON.parse(new TextDecoder().decode(read.bytes)) };
  } catch {
    return { ok: false, reason: "bad_request" };
  }
}
