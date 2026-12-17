import { findDuplicatedRows } from './find-duplicated-rows.mongodb.js'
import {
  REPORT_SUBMISSION,
  measureDuplicateRowImpact
} from './measure-duplicate-row-impact.js'

/**
 * @import { Db } from 'mongodb'
 * @import { TypedLogger } from '#common/hapi-types.js'
 * @import { DuplicateRowImpactTotals, Repositories, ReportSubmission, SubmissionTotals, SummaryLogFinding, WriteTimes } from './measure-duplicate-row-impact.js'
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
 *     organisationAdministrationRepository: Repositories['organisationsRepository']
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

/** @param {SummaryLogFinding} finding */
const formatFinding = (finding) =>
  [
    'Duplicate row states in summary log:',
    `summaryLogFileId=${finding.summaryLogFileId}`,
    `organisationId=${finding.ledger.organisationId}`,
    `registrationId=${finding.ledger.registrationId}`,
    `accreditationId=${finding.ledger.accreditationId}`,
    `year=${finding.ledger.year}`,
    `duplicatedRows=${finding.duplicatedRows}`,
    `stillLatest=${finding.stillLatest ? 'yes' : 'no'}`,
    `differingFields=${listCounts(finding.differingFields)}`,
    `rowsWithoutLiveState=${finding.rowsWithoutLiveState}`,
    ...writeTimes(finding.extraStatesWritten),
    `reports=${
      finding.reports
        .map(({ id, outcome, submission }) => `${id}:${outcome}:${submission}`)
        .join(',') || 'none'
    }`
  ].join(' ')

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
  `${submission}TonnageReceived=${overstatedTonnage.received}`,
  `${submission}TonnageExported=${overstatedTonnage.exported}`,
  `${submission}TonnageReceivedNotExported=${overstatedTonnage.receivedNotExported}`,
  `${submission}TonnageRefusedOrStopped=${overstatedTonnage.refusedOrStopped}`,
  `${submission}TonnageRepatriated=${overstatedTonnage.repatriated}`,
  `${submission}TonnageSentOn=${overstatedTonnage.sentOn}`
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
    ...writeTimes(totals.extraStatesWritten),
    `reports=${totals.reports}`,
    `overstatedReports=${totals.overstatedReports}`,
    `undeterminedReports=${totals.undeterminedReports}`,
    ...Object.values(REPORT_SUBMISSION).flatMap((submission) =>
      formatSubmissionTotals(submission, totals.bySubmission[submission])
    )
  ].join(' ')

/** @param {MeasuringServer} server */
const measure = async (server) => {
  const { rows, complete } = await findDuplicatedRows(server.db)
  const { logs, totals } = await measureDuplicateRowImpact(rows, {
    summaryLogsRepository: server.app.summaryLogsRepository,
    reportsRepository: server.app.reportsRepository,
    organisationsRepository: server.app.organisationAdministrationRepository
  })
  for (const finding of logs) {
    server.logger.info({ message: formatFinding(finding) })
  }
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
