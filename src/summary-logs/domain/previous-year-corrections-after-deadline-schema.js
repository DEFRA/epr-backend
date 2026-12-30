import Joi from 'joi'

import { yearSchema } from '#common/validation/year-schema.js'
import { wasteRecordTypeSchema } from '#waste-records/index.js'

/** @import {Year} from '#common/helpers/dates/year.js' */
/** @import {WasteRecordType} from '#waste-records/index.js' */

/** @typedef {{ field: string }} PreviousYearCorrectedField */

/**
 * A row in this upload that gives a previous-year row's value differently after
 * that year's correction deadline, so its value is the one used.
 *
 * @typedef {{
 *   wasteRecordType: WasteRecordType,
 *   rowId: string,
 *   previousYearRowId: string,
 *   fields: PreviousYearCorrectedField[]
 * }} PreviousYearCorrectedRow
 */

/**
 * @typedef {{
 *   previousYear: Year,
 *   count: number,
 *   rows: PreviousYearCorrectedRow[]
 * }} PreviousYearCorrectionsAfterDeadline
 */

// Matches MAX_ROWS_PER_BUCKET in loads-by-period-status-schema.js; count carries the full total.
export const MAX_PREVIOUS_YEAR_CORRECTED_ROWS = 100

const previousYearCorrectedRowSchema = Joi.object({
  wasteRecordType: wasteRecordTypeSchema.required(),
  rowId: Joi.string().required(),
  previousYearRowId: Joi.string().required(),
  fields: Joi.array()
    .items(
      Joi.object({ field: Joi.string().required() }).label(
        'PreviousYearCorrectedField'
      )
    )
    .min(1)
    .required()
    .label('PreviousYearCorrectedFields')
}).label('PreviousYearCorrectedRow')

export const previousYearCorrectionsAfterDeadlineSchema = Joi.object({
  previousYear: yearSchema().required(),
  count: Joi.number().integer().min(0).required(),
  rows: Joi.array()
    .items(previousYearCorrectedRowSchema)
    .unique(
      (a, b) => a.wasteRecordType === b.wasteRecordType && a.rowId === b.rowId
    )
    .max(MAX_PREVIOUS_YEAR_CORRECTED_ROWS)
    .required()
    .label('PreviousYearCorrectedRows')
}).description(
  'Present once validation has compared the linked rows of a template that tells the operator about corrections after the correction deadline, with count 0 when it found none. Absent otherwise.'
)
