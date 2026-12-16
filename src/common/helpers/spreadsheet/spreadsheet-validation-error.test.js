import { VALIDATION_CODE } from '#common/enums/validation.js'
import { SpreadsheetValidationError } from './spreadsheet-validation-error.js'

describe('SpreadsheetValidationError', () => {
  it('should default to SPREADSHEET_INVALID_ERROR code when no code provided', () => {
    const error = new SpreadsheetValidationError('Some error message')

    expect(error.code).toBe(VALIDATION_CODE.SPREADSHEET_INVALID_ERROR)
    expect(error.message).toBe('Some error message')
    expect(error.name).toBe('SpreadsheetValidationError')
  })

  it('should use provided code when specified', () => {
    const error = new SpreadsheetValidationError(
      'Duplicate marker',
      VALIDATION_CODE.SPREADSHEET_MALFORMED_MARKERS
    )

    expect(error.code).toBe(VALIDATION_CODE.SPREADSHEET_MALFORMED_MARKERS)
    expect(error.message).toBe('Duplicate marker')
  })
})
