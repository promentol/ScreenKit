// A failure `screenkit bundle` can explain. Its message is the whole report --
// what is wrong, where, and what to do -- and the CLI prints it and exits
// non-zero. Anything else that escapes is a bug and keeps its stack.
export class BundleError extends Error {
  constructor(message, options) {
    super(message, options)
    this.name = 'BundleError'
  }
}

// A failure any other `screenkit` command can explain, printed the same way:
// the message is the whole report, and the process exits 1 without a stack.
export class CliError extends Error {
  constructor(message, options) {
    super(message, options)
    this.name = 'CliError'
  }
}

/** Errors whose message is the report, so the CLI prints them without a stack. */
export function isReported(err) {
  return err instanceof BundleError || err instanceof CliError
}

// A command line that cannot be run as written: exits 2, like the old `bundle`.
export class UsageError extends CliError {
  constructor(message, options) {
    super(message, options)
    this.name = 'UsageError'
    this.exitCode = 2
  }
}
