import { StatusCodes } from 'http-status-codes'
import { SCOPES } from '#common/helpers/auth/constants.js'
import { buildMarketInsightsExportArchive } from '#market-insights/application/build-export-archive.js'
import {
  monthlyPeriodParamsSchema,
  publishedMonthsThrough
} from './published-months.js'
import { marketInsightsDownloadDisposition } from './download-disposition.js'

/** @import { HapiRequest, HapiResponseToolkit } from '#common/hapi-types.js' */
/** @import { Year } from '#common/helpers/dates/year.js' */

export const marketInsightsExportZipPath =
  '/v1/market-insights/{year}/{cadence}/{period}/export.zip'

export const marketInsightsExportZipGet = {
  method: 'GET',
  path: marketInsightsExportZipPath,
  options: {
    auth: {
      scope: [SCOPES.marketDataRead]
    },
    tags: ['api', 'market-insights'],
    validate: {
      params: monthlyPeriodParamsSchema
    },
    plugins: {
      'hapi-swagger': {
        produces: ['application/zip'],
        responses: {
          [StatusCodes.OK]: {
            description: 'Zip of CSVs behind the market insights pages'
          }
        }
      }
    }
  },
  /**
   * Every figure behind the market insights pages, as a zip of CSVs, built and
   * streamed within the request.
   *
   * This takes tens of seconds. It is accepted: the export is run occasionally,
   * by one regulator at a time, who is waiting for it.
   *
   * @param {HapiRequest & {
   *   params: { year: Year, cadence: 'monthly', period: number },
   *   ledgerRepository: import('#waste-balances/repository/ledger-port.js').WasteBalanceLedgerRepository,
   *   summaryLogRowStatesRepository: import('#waste-records/index.js').SummaryLogRowStatesRepository,
   *   organisationReadRepository: import('#organisation-read-model/index.js').OrganisationReadRepository,
   *   reportsRepository: import('#reports/repository/port.js').ReportsRepository
   * }} request
   * @param {HapiResponseToolkit} h
   */
  handler: async (request, h) => {
    const { params, logger } = request

    const now = new Date()
    // Rejects a period that has not ended, before any figure work starts.
    const months = publishedMonthsThrough(params, now, 'market_insights_export')

    const archive = await buildMarketInsightsExportArchive({
      ledgerRepository: request.ledgerRepository,
      summaryLogRowStatesRepository: request.summaryLogRowStatesRepository,
      organisationReadRepository: request.organisationReadRepository,
      reportsRepository: request.reportsRepository,
      logger,
      year: params.year,
      cadence: params.cadence,
      period: params.period,
      months,
      now
    })

    return h
      .response(archive)
      .type('application/zip')
      .header(
        'Content-Disposition',
        marketInsightsDownloadDisposition(params, now, 'zip')
      )
  }
}
