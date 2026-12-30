import Joi from 'joi'

import { yearSchema } from '#common/validation/year-schema.js'
import { wasteRecordTypeSchema } from '#waste-records/index.js'

/**
 * Shared Joi schema for the later-year rows a previous-year upload affects
 * (ADR-0062).
 *
 * Used by both repository (storage validation) and route (response validation).
 */

/** @import {WasteRecordType} from '#waste-records/index.js' */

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
  wasteRecordType: wasteRecordTypeSchema.required(),
  rowId: Joi.string().required(),
  link: Joi.object({
    rowId: Joi.string().required()
  }).required()
}).label('AffectedLaterYearRow')

export const affectedLaterYearRowsSchema = Joi.object({
  year: yearSchema().required(),
  count: Joi.number().integer().min(0).required(),
  rows: Joi.array()
    .items(affectedLaterYearRowSchema)
    .unique(
      (a, b) => a.wasteRecordType === b.wasteRecordType && a.rowId === b.rowId
    )
    .max(MAX_AFFECTED_LATER_YEAR_ROWS)
    .label('AffectedLaterYearRowList')
    .required()
}).description(
  'Present once validation has looked for later-year rows this upload affects, with count 0 when it found none. Absent when it did not look.'
)
