import { VALIDATION_CODE } from '#common/enums/validation.js'

/**
 * Error thrown when spreadsheet structure validation fails.
 * This allows callers to distinguish structural issues from other errors.
 */
export class SpreadsheetValidationError extends Error {
  /**
   * @param {string} message - Error message
   * @param {string} [code] - Validation code for i18n/translation on the client side
   * @param {ErrorOptions} [options] - Standard Error options (e.g. `{ cause }`)
   */
  constructor(
    message,
    code = VALIDATION_CODE.SPREADSHEET_INVALID_ERROR,
    options = {}
  ) {
    super(message, options)
    this.name = 'SpreadsheetValidationError'
    /** @type {string} */
    this.code = code
  }
}
