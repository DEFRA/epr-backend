import { StatusCodes } from 'http-status-codes'
import { SCOPES } from '#common/helpers/auth/constants.js'
import { getAuthConfig } from '#common/helpers/auth/get-auth-config.js'
import { streamCsvExportToReadable } from '../application/stream-csv-export.js'
import { exportYearQuery } from './year-query.js'

/** @import { HapiRequest } from '#common/hapi-types.js' */
/** @import { Year } from '#common/helpers/dates/year.js' */
/** @import { SummaryLogRowStatesRepository } from '#waste-records/index.js' */
/** @import { WasteBalanceLedgerRepository } from '#waste-balances/repository/ledger-port.js' */
/** @import { SummaryLogsRepository } from '#summary-logs/repository/port.js' */

export const getWasteRecordsExportPath = '/v1/admin/waste-records/export.csv'

// Drop the trailing `.sssZ` (5 chars) from `new Date().toISOString()` to keep
// just second-precision and then re-add `Z` after swapping `:` for `-`.
const ISO_MILLISECOND_SUFFIX_LENGTH = 5

/**
 * @param {Year} year
 * @returns {string}
 */
const buildFilename = (year) => {
  // ISO is `YYYY-MM-DDTHH:MM:SS.sssZ`; we want second precision and `:` swapped
  // for `-` so the name is filesystem-safe.
  const stamp = new Date()
    .toISOString()
    .slice(0, -ISO_MILLISECOND_SUFFIX_LENGTH)
    .replaceAll(':', '-')
  return `waste-records-${year}-${stamp}Z.csv`
}

export const wasteRecordsExportRoute = {
  method: 'GET',
  path: getWasteRecordsExportPath,
  options: {
    auth: getAuthConfig([SCOPES.adminRead]),
    tags: ['api', 'admin'],
    validate: {
      // A single registration's export is served by natural key.
      query: exportYearQuery
    },
    plugins: {
      'hapi-swagger': {
        produces: ['text/csv'],
        responses: {
          [StatusCodes.OK]: { description: 'CSV of waste records for the year' }
        }
      }
    }
  },
  /**
   * @param {HapiRequest & {
   *   query: { year: Year },
   *   summaryLogRowStatesRepository: SummaryLogRowStatesRepository,
   *   ledgerRepository: WasteBalanceLedgerRepository,
   *   summaryLogsRepository: SummaryLogsRepository
   * }} request
   */
  handler: (request, h) => {
    const stream = streamCsvExportToReadable({
      organisationReadRepository: request.organisationReadRepository,
      summaryLogRowStatesRepository: request.summaryLogRowStatesRepository,
      ledgerRepository: request.ledgerRepository,
      summaryLogsRepository: request.summaryLogsRepository,
      year: request.query.year,
      logger: request.logger
    })

    return h
      .response(stream)
      .type('text/csv; charset=utf-8')
      .header(
        'Content-Disposition',
        `attachment; filename="${buildFilename(request.query.year)}"`
      )
  }
}
