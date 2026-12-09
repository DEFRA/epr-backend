import {
  isAnswered,
  isYes
} from '#domain/summary-logs/table-schemas/shared/answers.js'
import { LOADS_EXPORTED_FIELDS as FIELDS } from '#domain/summary-logs/table-schemas/exporter-registered-only/fields.js'

/** @import {YearLinking} from '#domain/summary-logs/table-schemas/index.js' */

export const INCOMPLETE_REASON = Object.freeze({
  NOT_YET_REPATRIATED: 'Refused or stopped, not yet repatriated',
  NOT_YET_EXPORTED: 'Not yet exported',
  NOT_YET_RECEIVED: 'Not yet received by overseas reprocessor',
  REFUSED_OR_STOPPED_NOT_RECORDED: 'Refused or stopped not recorded'
})

/**
 * The first reason that applies to a previous year's row that is not
 * complete. Both exporter tables name these columns alike.
 *
 * @param {YearLinking} linking - The later year's linking table
 * @param {Record<string, unknown>} row - The previous year's row, as stored
 * @returns {string}
 */
export const whyIncomplete = (linking, row) => {
  if (
    isYes(row[FIELDS.WAS_THE_WASTE_REFUSED]) ||
    isYes(row[FIELDS.WAS_THE_WASTE_STOPPED])
  ) {
    return INCOMPLETE_REASON.NOT_YET_REPATRIATED
  }
  if (!linking.receivedOverseas) {
    return INCOMPLETE_REASON.REFUSED_OR_STOPPED_NOT_RECORDED
  }
  return isAnswered(row[FIELDS.DATE_OF_EXPORT])
    ? INCOMPLETE_REASON.NOT_YET_RECEIVED
    : INCOMPLETE_REASON.NOT_YET_EXPORTED
}
