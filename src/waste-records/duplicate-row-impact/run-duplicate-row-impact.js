import { findDuplicatedRows } from './find-duplicated-rows.mongodb.js'
import {
  REPORT_SUBMISSION,
  measureDuplicateRowImpact
} from './measure-duplicate-row-impact.js'

/**
 * @import { Db } from 'mongodb'
 * @import { TypedLogger } from '#common/hapi-types.js'
 * @import { DuplicateRowImpactTotals, Repositories, ReportSubmission, SubmissionTotals, WriteTimes } from './measure-duplicate-row-impact.js'
 * @import { SectionTonnage } from './report-overstatement.js'
 */

/**
 * What the measurement uses of the started server.
 *
 * @typedef {{
 *   db: Db,
 *   logger: Pick<TypedLogger, 'info' | 'error'>,
 *   app: {
 *     summaryLogsRepository: Repositories['summaryLogsRepository'],
 *     reportsRepository: Repositories['reportsRepository'],
 *     summaryLogRowStatesRepository: Repositories['summaryLogRowStatesRepository']
 *   }
 * }} MeasuringServer
 */

/** @param {WriteTimes | null} times */
const writeTimes = (times) =>
  times
    ? [
        `extraStatesWrittenFrom=${times.earliest.toISOString()}`,
        `extraStatesWrittenTo=${times.latest.toISOString()}`
      ]
    : ['extraStatesWrittenFrom=none', 'extraStatesWrittenTo=none']

/** @param {Record<string, number>} counts */
const listCounts = (counts) =>
  Object.entries(counts)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, count]) => `${name}:${count}`)
    .join(',') || 'none'

/**
 * @param {string} prefix
 * @param {SectionTonnage} tonnage
 */
const formatTonnage = (prefix, tonnage) => [
  `${prefix}TonnageReceived=${tonnage.received}`,
  `${prefix}TonnageExported=${tonnage.exported}`,
  `${prefix}TonnageReceivedNotExported=${tonnage.receivedNotExported}`,
  `${prefix}TonnageRefusedOrStopped=${tonnage.refusedOrStopped}`,
  `${prefix}TonnageRepatriated=${tonnage.repatriated}`,
  `${prefix}TonnageSentOn=${tonnage.sentOn}`
]

/**
 * @param {ReportSubmission} submission
 * @param {SubmissionTotals} totals
 */
const formatSubmissionTotals = (
  submission,
  { overstatedTonnage, ...counts }
) => [
  `${submission}Reports=${counts.reports}`,
  `${submission}Overstated=${counts.overstatedReports}`,
  `${submission}Undetermined=${counts.undeterminedReports}`,
  ...formatTonnage(submission, overstatedTonnage)
]

/**
 * @param {DuplicateRowImpactTotals} totals
 * @param {boolean} allListed - whether MongoDB listed every duplicated row
 */
const formatTotals = (totals, allListed) =>
  [
    totals.summaryLogs === 0
      ? 'Duplicate row states summary: none found'
      : 'Duplicate row states summary:',
    `allDuplicatesListed=${allListed ? 'yes' : 'no'}`,
    `summaryLogs=${totals.summaryLogs}`,
    `ledgers=${totals.ledgers}`,
    `organisations=${totals.organisations}`,
    `duplicatedRows=${totals.duplicatedRows}`,
    `stillLatest=${totals.stillLatest}`,
    `rowsWithoutLiveState=${totals.rowsWithoutLiveState}`,
    `differingFields=${listCounts(totals.differingFields)}`,
    ...writeTimes(totals.extraStatesWritten),
    `reports=${totals.reports}`,
    `overstatedReports=${totals.overstatedReports}`,
    `undeterminedReports=${totals.undeterminedReports}`,
    ...Object.values(REPORT_SUBMISSION).flatMap((submission) =>
      formatSubmissionTotals(submission, totals.bySubmission[submission])
    ),
    ...formatTonnage('stillLatestExtra', totals.stillLatestExtraTonnage)
  ].join(' ')

/** @param {MeasuringServer} server */
const measure = async (server) => {
  const { rows, complete } = await findDuplicatedRows(server.db)
  const totals = await measureDuplicateRowImpact(rows, server.app)
  server.logger.info({ message: formatTotals(totals, complete) })
}

/**
 * Names a failure without its message, which can quote a document.
 *
 * @param {unknown} error
 */
const describeFailure = (error) => {
  const name = error instanceof Error ? error.name : undefined
  const codeName =
    error instanceof Error &&
    'codeName' in error &&
    typeof error.codeName === 'string'
      ? error.codeName
      : undefined
  return [name, codeName].filter(Boolean).join(' ') || 'unknown error'
}

/**
 * Measures how far the duplicate summary-log row states reach into stored
 * figures, and logs it. It only reads, so each instance measures and logs on
 * its own.
 *
 * @param {MeasuringServer} server
 */
export const runDuplicateRowImpact = async (server) => {
  try {
    await measure(server)
  } catch (error) {
    server.logger.error({
      message: `Duplicate row impact failed: ${describeFailure(error)}`
    })
  }
}
