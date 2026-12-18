import { createSummaryLogExtractor } from '#summary-logs/application/extractor.js'
import {
  createOnSummaryLogUploaded,
  createReportsService
} from '#reports/index.js'

/** @import { ServerApp } from '#common/hapi-types.js' */
/** @import { SummaryLogHandlerDeps } from './summary-log-commands.js' */

/**
 * @typedef {Pick<ServerApp,
 *   | 'uploadsRepository'
 *   | 'summaryLogsRepository'
 *   | 'organisationReadRepository'
 *   | 'summaryLogRowStatesRepository'
 *   | 'ledgerRepository'
 *   | 'wasteBalanceService'
 *   | 'reportsRepository'
 *   | 'systemLogsRepository'
 * >} SummaryLogHandlerSources
 */

/**
 * Builds the dependencies the summary log command handlers run against, from
 * wherever the registered dependencies are read: `server.app` for the queue
 * consumer, or a request for a route that runs the handlers in-process.
 *
 * @param {SummaryLogHandlerSources} sources
 * @returns {Omit<SummaryLogHandlerDeps, 'logger'>}
 */
export const buildSummaryLogHandlerDeps = ({
  uploadsRepository,
  summaryLogsRepository,
  organisationReadRepository,
  summaryLogRowStatesRepository,
  ledgerRepository,
  wasteBalanceService,
  reportsRepository,
  systemLogsRepository
}) => ({
  summaryLogsRepository,
  organisationReadRepository,
  summaryLogRowStatesRepository,
  ledgerRepository,
  wasteBalanceService,
  reportsService: createReportsService(reportsRepository),
  summaryLogExtractor: createSummaryLogExtractor({ uploadsRepository }),
  onSummaryLogUploaded: createOnSummaryLogUploaded({
    reportsRepository,
    systemLogsRepository
  })
})
