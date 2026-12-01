import Joi from 'joi'

import { yearSchema } from '#common/validation/year-schema.js'
import { WASTE_RECORD_TYPE } from '#domain/waste-records/model.js'

/**
 * Shared Joi schema for the later-year rows a previous-year upload affects
 * (ADR-0062).
 *
 * Used by both repository (storage validation) and route (response validation).
 */

/** @import {WasteRecordType} from '#domain/waste-records/model.js' */

/**
 * A later-year row that links a row this upload adjusts. A link never crosses
 * tables, so both rows share one waste record type.
 *
 * @typedef {{
 *   wasteRecordType: WasteRecordType,
 *   rowId: string,
 *   link: { rowId: string }
 * }} AffectedLaterYearRow
 */

/**
 * @typedef {{
 *   year: import('#common/helpers/dates/year.js').Year,
 *   count: number,
 *   rows: AffectedLaterYearRow[]
 * }} AffectedLaterYearRows
 */

// Matches MAX_ROW_IDS in loads-schema.js; count carries the full total.
export const MAX_AFFECTED_LATER_YEAR_ROWS = 100

const affectedLaterYearRowSchema = Joi.object({
  wasteRecordType: Joi.string()
    .valid(...Object.values(WASTE_RECORD_TYPE))
    .required(),
  rowId: Joi.string().required(),
  link: Joi.object({
    rowId: Joi.string().required()
  }).required()
})

export const affectedLaterYearRowsSchema = Joi.object({
  year: yearSchema().required(),
  count: Joi.number().integer().min(0).required(),
  rows: Joi.array()
    .items(affectedLaterYearRowSchema)
    .unique(
      (a, b) => a.wasteRecordType === b.wasteRecordType && a.rowId === b.rowId
    )
    .max(MAX_AFFECTED_LATER_YEAR_ROWS)
    .required()
}).description(
  'Present once validation has looked for later-year rows this upload affects, with count 0 when it found none. Absent when it did not look.'
)
