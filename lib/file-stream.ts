import { Readable } from "node:stream";
import type { OpenFile } from "./smb";

/** Bytes requested from the share per read; the SMB client splits this into pipelined requests. */
export const READ_SIZE = 2 * 1024 * 1024;

/** A stream over `[start, end]` of an open file. Destroying it closes the file. */
export function fileStream(file: OpenFile, start: number, end: number): Readable {
  let position = start;
  return new Readable({
    highWaterMark: READ_SIZE,
    read() {
      if (position > end) {
        this.push(null);
        return;
      }
      file.read(position, Math.min(READ_SIZE, end - position + 1)).then(
        (chunk) => {
          if (chunk.length === 0) {
            this.destroy(new Error("The file shrank while it was being served."));
            return;
          }
          position += chunk.length;
          this.push(chunk);
        },
        (err) => this.destroy(err),
      );
    },
    destroy(err, done) {
      file.close().finally(() => done(err));
    },
  });
}
