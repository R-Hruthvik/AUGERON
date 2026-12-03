/**
 * Handles an error on process.stdout. EPIPE means the reader closed the pipe, so the report has nowhere to go. The run
 * returns quietly with the exit code it already computed. Any other error is written to stderr, and the process exits
 * with 2. The writers and exit are passed in, so the handler has no side effects of its own.
 */
export function handleStdoutError(
  error: NodeJS.ErrnoException,
  writeStderr: (text: string) => void,
  exit: (code: number) => void,
): void {
  if (error.code === "EPIPE") return;
  writeStderr(`augeron: cannot write to stdout: ${error.message}\n`);
  exit(2);
}
