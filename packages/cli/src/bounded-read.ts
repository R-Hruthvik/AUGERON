import { constants } from "node:fs";
import { open, stat } from "node:fs/promises";

/** Bytes requested per read. The reader holds at most the size limit plus one chunk. */
const CHUNK_BYTES = 64 * 1024;

/**
 * The outcome of reading a path. `not-regular` covers FIFOs, devices, and sockets, which are never read. `too-large`
 * has a `size` when the file's size is known from its stat, and none when the file grew while it was being read.
 */
export type RegularFileRead =
  | { kind: "ok"; bytes: Buffer }
  | { kind: "not-regular" }
  | { kind: "too-large"; size?: number };

function errnoError(code: string, message: string): NodeJS.ErrnoException {
  const error: NodeJS.ErrnoException = new Error(message);
  error.code = code;
  return error;
}

/**
 * Reads a file without ever blocking on a FIFO and without reading more than `limit` bytes. The type and size checks
 * use stat on the open handle, so the file checked is the file read. Errors from open, stat, or read are thrown
 * for the caller to describe, except EISDIR, which is thrown with that code for a directory.
 */
export async function readRegularFile(absolute: string, limit: number): Promise<RegularFileRead> {
  let handle;
  try {
    // O_NONBLOCK keeps open() from waiting for a writer when the path is a FIFO. It has no effect on regular files.
    handle = await open(absolute, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
  } catch (error) {
    // open() fails with ENXIO on a UNIX socket. That is a socket, not a read error, so it is reported as such.
    if (typeof error === "object" && error !== null && "code" in error && error.code === "ENXIO") {
      const info = await stat(absolute).catch(() => undefined);
      if (info?.isSocket()) return { kind: "not-regular" };
    }
    throw error;
  }

  try {
    const info = await handle.stat();
    if (info.isDirectory()) throw errnoError("EISDIR", "EISDIR: illegal operation on a directory");
    if (!info.isFile()) return { kind: "not-regular" };
    if (info.size > limit) return { kind: "too-large", size: info.size };

    const chunk = Buffer.alloc(CHUNK_BYTES);
    const parts: Buffer[] = [];
    let total = 0;
    for (;;) {
      const { bytesRead } = await handle.read(chunk, 0, CHUNK_BYTES, null);
      if (bytesRead === 0) break;
      total += bytesRead;
      if (total > limit) return { kind: "too-large" };
      parts.push(Buffer.from(chunk.subarray(0, bytesRead)));
    }
    return { kind: "ok", bytes: Buffer.concat(parts, total) };
  } finally {
    await handle.close();
  }
}
