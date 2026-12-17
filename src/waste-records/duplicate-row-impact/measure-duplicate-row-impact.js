import { REPORT_STATUS } from '#reports/domain/report-status.js'

import { differingFields, findLiveState } from './duplicated-row.js'
import { extraTonnageOf, sumFigures } from './extra-tonnage.js'
import {
  REPORT_OVERSTATEMENT,
  measureReportOverstatement,
  measuredReportOf,
  tonnageBySection
} from './report-overstatement.js'

/**
 * @import { Report, ReportsRepository, ReportPerPeriod, ReportSummary } from '#reports/repository/port.js'
 * @import { SummaryLogsRepository } from '#summary-logs/repository/port.js'
 * @import { WasteBalanceLedgerId } from '#waste-balances/repository/ledger-schema.js'
 * @import { SummaryLogRowStatesRepository } from '../repository/port.js'
 * @import { DuplicatedRow } from './duplicated-row.js'
 * @import { LogState, ReportOverstatement, ReportOverstatementOutcome, SectionTonnage, TonnageFigures } from './report-overstatement.js'
 */

/**
 * @typedef {{
 *   summaryLogsRepository: Pick<SummaryLogsRepository, 'findLatestSubmitted'>,
 *   reportsRepository: Pick<ReportsRepository, 'findPeriodicReport' | 'findReportById'>,
 *   summaryLogRowStatesRepository: Pick<SummaryLogRowStatesRepository, 'findWasteRecordStatesForSummaryLog'>
 * }} Repositories
 */

/**
 * @typedef {{ earliest: Date, latest: Date }} WriteTimes
 */

/**
 * Whether the regulator has a report's figures: the current submission for
 * its period, an earlier submission since superseded or unsubmitted, or
 * never submitted. They are in that order.
 */
export const REPORT_SUBMISSION = Object.freeze({
  CURRENT: 'currentSubmission',
  EARLIER: 'earlierSubmission',
  NEVER: 'neverSubmitted'
})

/**
 * @typedef {typeof REPORT_SUBMISSION[keyof typeof REPORT_SUBMISSION]} ReportSubmission
 */

/**
 * @typedef {ReportOverstatement & { submission: ReportSubmission }} MeasuredReportOverstatement
 */

/**
 * The affected reports of one submission group, and the tonnage the
 * overstated ones among them overstate.
 *
 * @typedef {{
 *   reports: number,
 *   overstatedReports: number,
 *   undeterminedReports: number,
 *   overstatedTonnage: SectionTonnage
 * }} SubmissionTotals
 */

/**
 * How far the duplicated rows reach, as counts and totals only.
 *
 * @typedef {{
 *   summaryLogs: number,
 *   ledgers: number,
 *   organisations: number,
 *   duplicatedRows: number,
 *   stillLatest: number,
 *   rowsWithoutLiveState: number,
 *   differingFields: Record<string, number>,
 *   extraStatesWritten: WriteTimes | null,
 *   reports: number,
 *   overstatedReports: number,
 *   undeterminedReports: number,
 *   bySubmission: Record<ReportSubmission, SubmissionTotals>,
 *   stillLatestExtraTonnage: SectionTonnage
 * }} DuplicateRowImpactTotals
 */

/**
 * @param {DuplicatedRow[]} rows
 * @returns {DuplicatedRow[][]}
 */
const groupBySummaryLog = (rows) => {
  /** @type {Map<string, DuplicatedRow[]>} */
  const groups = new Map()
  for (const row of rows) {
    const group = groups.get(row.fileId)
    if (group) {
      group.push(row)
    } else {
      groups.set(row.fileId, [row])
    }
  }
  return [...groups.values()]
}

/** @param {WasteBalanceLedgerId} ledgerId */
const ledgerKey = ({
  organisationNumber,
  registrationNumber,
  accreditationNumber,
  year
}) =>
  JSON.stringify([
    organisationNumber,
    registrationNumber,
    accreditationNumber,
    year
  ])

/**
 * @param {ReportSummary} report
 * @param {ReportSummary | undefined} currentSubmission
 * @returns {ReportSubmission}
 */
const placement = (report, currentSubmission) => {
  if (report === currentSubmission) {
    return REPORT_SUBMISSION.CURRENT
  }
  return report.submittedAt === null
    ? REPORT_SUBMISSION.NEVER
    : REPORT_SUBMISSION.EARLIER
}

/**
 * Places each report of a period. The current submission is the latest report
 * still submitted, so a resubmission draft or an unsubmitted later report
 * leaves the earlier submission current.
 *
 * @param {ReportPerPeriod} period
 * @returns {{ id: string, submission: ReportSubmission }[]}
 */
const submissionsIn = ({ current, previousSubmissions }) => {
  const reports = [current, ...previousSubmissions].filter(
    (report) => report !== null
  )
  const [currentSubmission] = reports
    .filter(({ status }) => status === REPORT_STATUS.SUBMITTED)
    .sort((a, b) => b.submissionNumber - a.submissionNumber)
  return reports.map((report) => ({
    id: report.id,
    submission: placement(report, currentSubmission)
  }))
}

/**
 * @typedef {{ stored: Report, submission: ReportSubmission }} PlacedReport
 */

/**
 * Reads each registration's reports for a year once, however many of its
 * summary logs hold duplicates, each with whether the regulator has its
 * figures.
 *
 * @param {Repositories['reportsRepository']} reportsRepository
 * @returns {(ledgerId: WasteBalanceLedgerId) => Promise<PlacedReport[]>}
 */
const reportsOfRegistrationYear = (reportsRepository) => {
  /** @type {Map<string, Promise<PlacedReport[]>>} */
  const read = new Map()
  return ({ organisationNumber, registrationNumber, year }) => {
    const key = JSON.stringify([organisationNumber, registrationNumber, year])
    const cached = read.get(key)
    if (cached !== undefined) {
      return cached
    }
    const reports = reportsRepository
      .findPeriodicReport({ organisationNumber, registrationNumber, year })
      .then((periodicReport) =>
        Promise.all(
          Object.values(periodicReport?.reports ?? {})
            .flatMap((periods) => Object.values(periods).flatMap(submissionsIn))
            .map(async ({ id, submission }) => ({
              stored: await reportsRepository.findReportById(id),
              submission
            }))
        )
      )
    read.set(key, reports)
    return reports
  }
}

/**
 * How far the summary log's duplicated rows overstate a report created from
 * it. A report that does not say what it reports is undetermined.
 *
 * @param {Report} stored
 * @param {LogState[]} logStates
 * @param {DuplicatedRow[]} rows
 * @returns {ReportOverstatement}
 */
const overstatementOf = (stored, logStates, rows) => {
  const report = measuredReportOf(stored)
  return report
    ? measureReportOverstatement(report, logStates, rows)
    : { outcome: REPORT_OVERSTATEMENT.UNDETERMINED, overstatedTonnage: {} }
}

/**
 * Whether one summary log is still its ledger's latest, the tonnage its extra
 * states count a second time in the live figures while it is, and how far its
 * duplicated rows overstate each report created from it. The log's states are
 * read only where a report was created from it.
 *
 * @param {DuplicatedRow[]} rows - the log's duplicated rows
 * @param {Omit<Repositories, 'reportsRepository'> & {
 *   reportsOf: (ledgerId: WasteBalanceLedgerId) => Promise<PlacedReport[]>
 * }} readers
 * @returns {Promise<{
 *   stillLatest: boolean,
 *   extraTonnage: TonnageFigures,
 *   reports: MeasuredReportOverstatement[]
 * }>}
 */
const measureSummaryLog = async (
  rows,
  { summaryLogsRepository, summaryLogRowStatesRepository, reportsOf }
) => {
  const [{ fileId, ledgerId }] = rows
  const latest = await summaryLogsRepository.findLatestSubmitted(ledgerId)
  const reports = (await reportsOf(ledgerId)).filter(
    ({ stored }) => stored.source?.summaryLogId === fileId
  )
  const logStates =
    reports.length === 0
      ? []
      : await summaryLogRowStatesRepository.findWasteRecordStatesForSummaryLog(
          ledgerId,
          fileId
        )
  const stillLatest = latest?.summaryLog.file.id === fileId
  return {
    stillLatest,
    extraTonnage: stillLatest ? extraTonnageOf(rows) : {},
    reports: reports.map(({ stored, submission }) => ({
      submission,
      ...overstatementOf(stored, logStates, rows)
    }))
  }
}

/**
 * @param {DuplicatedRow[]} rows
 * @returns {Record<string, number>}
 */
const countDifferingFields = (rows) => {
  /** @type {Record<string, number>} */
  const counts = {}
  for (const field of rows.flatMap(({ states }) => differingFields(states))) {
    counts[field] = (counts[field] ?? 0) + 1
  }
  return counts
}

/**
 * @param {Date[]} times
 * @returns {WriteTimes | null}
 */
const writeTimesOf = (times) => {
  if (times.length === 0) {
    return null
  }
  let [earliest] = times
  let [latest] = times
  for (const time of times) {
    earliest = time < earliest ? time : earliest
    latest = time > latest ? time : latest
  }
  return { earliest, latest }
}

/**
 * When each extra state was written, for the rows whose live state shows.
 *
 * @param {DuplicatedRow[]} rows
 * @returns {Date[]}
 */
const extraStateWriteTimes = (rows) =>
  rows.flatMap(({ states }) => {
    const live = findLiveState(states)
    return live
      ? states
          .filter((state) => state !== live)
          .map(({ writtenAt }) => writtenAt)
      : []
  })

/**
 * @param {ReportOverstatement[]} reports
 * @param {ReportOverstatementOutcome} outcome
 */
const countReports = (reports, outcome) =>
  reports.filter((report) => report.outcome === outcome).length

/**
 * @param {MeasuredReportOverstatement[]} measured
 * @param {ReportSubmission} submission
 * @returns {SubmissionTotals}
 */
const submissionTotals = (measured, submission) => {
  const inGroup = measured.filter((report) => report.submission === submission)
  return {
    reports: inGroup.length,
    overstatedReports: countReports(inGroup, REPORT_OVERSTATEMENT.OVERSTATED),
    undeterminedReports: countReports(
      inGroup,
      REPORT_OVERSTATEMENT.UNDETERMINED
    ),
    overstatedTonnage: tonnageBySection(
      sumFigures(inGroup.map((report) => report.overstatedTonnage))
    )
  }
}

/**
 * Measures how far the duplicated rows reach: how many summary logs, ledgers
 * and organisations hold them, how many of the logs are still their ledger's
 * latest and what their extra states add to the live figures, how their
 * states differ, when the extra states were written, and how many reports
 * created from the logs are overstated. Totals go by whether
 * the regulator has a report's figures, so a period superseded by a
 * submission from the same log counts once in each.
 *
 * @param {DuplicatedRow[]} duplicatedRows
 * @param {Repositories} repositories
 * @returns {Promise<DuplicateRowImpactTotals>}
 */
export const measureDuplicateRowImpact = async (
  duplicatedRows,
  { reportsRepository, ...readers }
) => {
  const byLog = groupBySummaryLog(duplicatedRows)
  const reportsOf = reportsOfRegistrationYear(reportsRepository)
  const logs = []
  for (const rows of byLog) {
    logs.push(await measureSummaryLog(rows, { ...readers, reportsOf }))
  }
  const measured = logs.flatMap(({ reports }) => reports)
  const ledgerIds = byLog.map(([{ ledgerId }]) => ledgerId)

  return {
    summaryLogs: byLog.length,
    ledgers: new Set(ledgerIds.map(ledgerKey)).size,
    organisations: new Set(
      ledgerIds.map(({ organisationNumber }) => organisationNumber)
    ).size,
    duplicatedRows: duplicatedRows.length,
    stillLatest: logs.filter(({ stillLatest }) => stillLatest).length,
    rowsWithoutLiveState: duplicatedRows.filter(
      ({ states }) => !findLiveState(states)
    ).length,
    differingFields: countDifferingFields(duplicatedRows),
    extraStatesWritten: writeTimesOf(extraStateWriteTimes(duplicatedRows)),
    reports: measured.length,
    overstatedReports: countReports(measured, REPORT_OVERSTATEMENT.OVERSTATED),
    undeterminedReports: countReports(
      measured,
      REPORT_OVERSTATEMENT.UNDETERMINED
    ),
    bySubmission: {
      [REPORT_SUBMISSION.CURRENT]: submissionTotals(
        measured,
        REPORT_SUBMISSION.CURRENT
      ),
      [REPORT_SUBMISSION.EARLIER]: submissionTotals(
        measured,
        REPORT_SUBMISSION.EARLIER
      ),
      [REPORT_SUBMISSION.NEVER]: submissionTotals(
        measured,
        REPORT_SUBMISSION.NEVER
      )
    },
    stillLatestExtraTonnage: tonnageBySection(
      sumFigures(logs.map(({ extraTonnage }) => extraTonnage))
    )
  }
}
