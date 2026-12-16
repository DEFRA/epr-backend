import { suppliedDateBeforeSummaryLogYear } from './supplied-date-before-summary-log-year.js'
import { previousYearRowAlreadyLinked } from './previous-year-row-already-linked.js'
import { previousYearRowComplete } from './previous-year-row-complete.js'
import { previousYearRowExportedWithoutDate } from './previous-year-row-exported-without-date.js'
import { previousYearRowMissingData } from './previous-year-row-missing-data.js'
import { previousYearRowRefusedOrStopped } from './previous-year-row-refused-or-stopped.js'
import { previousYearRowValueDiffers } from './previous-year-row-value-differs.js'
import { previousYearRowAlreadyRefused } from './previous-year-row-already-refused.js'

/** @import {ValidationIssue} from '#common/validation/validation-issues.js' */
/** @import {ComparedLinkedRow} from '../index.js' */

/** @typedef {(linkedRow: ComparedLinkedRow) => readonly ValidationIssue[]} LinkedRowRule */

/**
 * The rules on a row linked to a previous year's row, in tiers. A tier runs
 * only when every earlier tier finds nothing: a link that cannot be used is
 * fixed first, then a previous year row missing data, a date of export or a
 * refusal or stop is fixed in that year's log, and only then are the values
 * the link gives checked. Every rule in a tier runs; one that applies only on
 * some dates checks them itself.
 *
 * @type {readonly (readonly LinkedRowRule[])[]}
 */
const LINKED_ROW_RULE_TIERS = Object.freeze([
  Object.freeze([previousYearRowComplete, previousYearRowAlreadyLinked]),
  Object.freeze([
    previousYearRowExportedWithoutDate,
    previousYearRowMissingData,
    previousYearRowRefusedOrStopped
  ]),
  Object.freeze([
    suppliedDateBeforeSummaryLogYear,
    previousYearRowValueDiffers,
    previousYearRowAlreadyRefused
  ])
])

/** @type {LinkedRowRule} */
export const checkAgainstPreviousYearRow = (linkedRow) => {
  for (const tier of LINKED_ROW_RULE_TIERS) {
    const issues = tier.flatMap((rule) => rule(linkedRow))
    if (issues.length > 0) {
      return issues
    }
  }
  return []
}
