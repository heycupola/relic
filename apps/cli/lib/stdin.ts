/**
 * Standard input as byte chunks, for input that is piped or redirected in.
 *
 * Read this, not `process.stdin`. On Bun 1.3.11, which builds the release, `process.stdin`
 * yields nothing for a regular file under 64 KiB (`relic … --stdin < file`, or a here-document
 * in zsh) once the stream has been looked at and one turn of the event loop has passed. An
 * import of `stdin` from `node:process` is such a look, and so is `process.stdin.isTTY`. Pipes
 * and sockets are not affected, and neither is this stream.
 */
export function stdinChunks(): AsyncIterable<Uint8Array> {
  return Bun.stdin.stream();
}
