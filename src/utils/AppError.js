class AppError extends Error {
  constructor(message, statusCode, extra = null) {
    super(message);
    this.name = this.constructor.name;
    this.statusCode = statusCode;
    this.isOperational = true; // Flag as expected client-facing error

    // If `extra` has `code` key, move it to this.code, even if its value
    // is 0 or '', , NOT on truthiness.
    // Old `(extra && extra.code) || undefined` version threw falsy-but-valid
    // (code:0, code:'') while strip branch below still removed it from extra
    // code so falsy code vanished from BOTH this.code & extra. Presence check
    // keeps them consistent: if caller put `code` key there, honor it
    if (extra && 'code' in extra) {
      const { code, ...rest } = extra;
      this.code = code; // verbatim — may be 0/'' if caller meant that
      // Consume `code` out of extra so it doesn't appear twice (once as
      // this.code/error.code, once nested in extra) in logs & GlitchTip
      this.extra = Object.keys(rest).length ? rest : null;
    } else {
      this.code = undefined;
      this.extra = extra; // Optional context (e.g { reason, attempts })
    }

    // NodeJs Trick: Rebuild Error Stack Trace & Leave Out This File So When
    // AppError Thrown In Other Files, First Line Doesn't Show This File
    // Without This Line, All Thrown AppErrors Shows This File - Annoying
    // If You Only Run This For 5xx Errors, 4xx Errors Still Has Annoyance
    Error.captureStackTrace(this, this.constructor);
  }
}

module.exports = AppError;
