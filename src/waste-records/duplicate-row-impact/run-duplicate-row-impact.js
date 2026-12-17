import { findDuplicatedRows } from './find-duplicated-rows.mongodb.js'
import {
  REPORT_SUBMISSION,
  measureDuplicateRowImpact
} from './measure-duplicate-row-impact.js'

/**
 * @import { StartedServer } from '#common/hapi-types.js'
 * @import { DuplicateRowImpactTotals, ReportSubmission, SubmissionTotals, SummaryLogFinding, WriteTimes } from './measure-duplicate-row-impact.js'
 */

const LOCK_NAME = 'duplicate-row-impact'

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

/** @param {DuplicateRowImpactTotals} totals */
const formatTotals = (totals) =>
  [
    totals.summaryLogs === 0
      ? 'Duplicate row states summary: none found'
      : 'Duplicate row states summary:',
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

/** @param {StartedServer} server */
const measure = async (server) => {
  const rows = await findDuplicatedRows(server.db)
  const { logs, totals } = await measureDuplicateRowImpact(rows, {
    summaryLogsRepository: server.app.summaryLogsRepository,
    reportsRepository: server.app.reportsRepository,
    organisationsRepository: server.app.organisationAdministrationRepository
  })
  for (const finding of logs) {
    server.logger.info({ message: formatFinding(finding) })
  }
  server.logger.info({ message: formatTotals(totals) })
}

/**
 * Names a failure without its message, which can quote a document.
 *
 * @param {unknown} error
 */
const describeFailure = (error) => {
  const { name, codeName } =
    /** @type {{ name?: string, codeName?: string }} */ (error)
  return [name, codeName].filter(Boolean).join(' ') || 'unknown error'
}

/**
 * Measures how far the duplicate summary-log row states reach into stored
 * figures, and logs it. It only reads, and runs under a cross-instance lock so
 * instances starting together measure once.
 *
 * @param {StartedServer} server
 */
export const runDuplicateRowImpact = async (server) => {
  try {
    const lock = await server.locker.lock(LOCK_NAME)
    if (!lock) {
      server.logger.info({
        message: 'Unable to obtain lock, skipping duplicate row impact'
      })
      return
    }
    try {
      await measure(server)
    } finally {
      await lock.free()
    }
  } catch (error) {
    server.logger.error({
      message: `Duplicate row impact failed: ${describeFailure(error)}`
    })
  }
}
