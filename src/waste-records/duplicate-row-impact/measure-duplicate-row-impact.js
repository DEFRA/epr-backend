import { add, toNumber } from '#common/helpers/decimal-utils.js'
import { REPORT_STATUS } from '#reports/domain/report-status.js'

import { differingFields, findLiveState } from './duplicated-row.js'
import {
  REPORT_OVERSTATEMENT,
  measureReportOverstatement,
  tonnageBySection
} from './report-overstatement.js'

/**
 * @import { Year } from '#common/helpers/dates/year.js'
 * @import { OrganisationAdministrationRepository } from '#repositories/organisations/administration-port.js'
 * @import { ReportsRepository, ReportPerPeriod } from '#reports/repository/port.js'
 * @import { SummaryLogsRepository } from '#summary-logs/repository/port.js'
 * @import { SummaryLogFileId } from '#summary-logs/domain/ids.js'
 * @import { WasteBalanceLedgerId } from '#waste-balances/repository/ledger-schema.js'
 * @import { DuplicatedRow } from './duplicated-row.js'
 * @import { MeasuredReport, ReportOverstatementOutcome, SectionTonnage, TonnageFigures } from './report-overstatement.js'
 */

/**
 * @typedef {{
 *   summaryLogsRepository: Pick<SummaryLogsRepository, 'findLatestSubmitted'>,
 *   reportsRepository: Pick<ReportsRepository, 'findPeriodicReport' | 'findReportById'>,
 *   organisationsRepository: Pick<OrganisationAdministrationRepository, 'findByOrganisationNumbers'>
 * }} Repositories
 */

/**
 * A ledger named by the database ids of its organisation, registration and
 * accreditation. An id is null where no organisation holds the number.
 *
 * @typedef {{
 *   organisationId: string | null,
 *   registrationId: string | null,
 *   accreditationId: string | null,
 *   year: Year
 * }} InternalLedgerId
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
 * @typedef {{
 *   id: string,
 *   outcome: ReportOverstatementOutcome,
 *   submission: ReportSubmission
 * }} AffectedReport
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
 * What one summary log's duplicates reach. It names the log and its ledger by
 * internal ids only, and holds no figure from the operator's data.
 *
 * @typedef {{
 *   summaryLogFileId: SummaryLogFileId,
 *   ledger: InternalLedgerId,
 *   duplicatedRows: number,
 *   stillLatest: boolean,
 *   differingFields: Record<string, number>,
 *   rowsWithoutLiveState: number,
 *   extraStatesWritten: WriteTimes | null,
 *   reports: AffectedReport[]
 * }} SummaryLogFinding
 */

/**
 * @typedef {{
 *   summaryLogs: number,
 *   ledgers: number,
 *   organisations: number,
 *   duplicatedRows: number,
 *   stillLatest: number,
 *   rowsWithoutLiveState: number,
 *   extraStatesWritten: WriteTimes | null,
 *   reports: number,
 *   overstatedReports: number,
 *   undeterminedReports: number,
 *   bySubmission: Record<ReportSubmission, SubmissionTotals>
 * }} DuplicateRowImpactTotals
 */

/**
 * @typedef {{ logs: SummaryLogFinding[], totals: DuplicateRowImpactTotals }} DuplicateRowImpact
 */

/**
 * @param {DuplicatedRow[]} rows
 * @returns {DuplicatedRow[][]}
 */
const groupBySummaryLog = (rows) => {
  /** @type {Map<string, DuplicatedRow[]>} */
  const groups = new Map()
  for (const row of rows) {
    groups.set(row.fileId, [...(groups.get(row.fileId) ?? []), row])
  }
  return [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, logRows]) => logRows)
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
 * @param {Repositories['organisationsRepository']} organisationsRepository
 * @param {WasteBalanceLedgerId[]} ledgerIds
 * @returns {Promise<(ledgerId: WasteBalanceLedgerId) => InternalLedgerId>}
 */
const internalLedgerIds = async (organisationsRepository, ledgerIds) => {
  const organisations = await organisationsRepository.findByOrganisationNumbers(
    [...new Set(ledgerIds.map(({ organisationNumber }) => organisationNumber))]
  )
  return ({
    organisationNumber,
    registrationNumber,
    accreditationNumber,
    year
  }) => {
    const organisation = organisations.find(
      (candidate) => candidate.organisationNumber === organisationNumber
    )
    const registration = organisation?.registrations.find(
      (candidate) => candidate.registrationNumber === registrationNumber
    )
    const accreditation = organisation?.accreditations.find(
      (candidate) =>
        accreditationNumber !== null &&
        candidate.accreditationNumber === accreditationNumber
    )
    return {
      organisationId: organisation?.id ?? null,
      registrationId: registration?.id ?? null,
      accreditationId: accreditation?.id ?? null,
      year
    }
  }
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
    submission:
      report === currentSubmission
        ? REPORT_SUBMISSION.CURRENT
        : report.submittedAt === null
          ? REPORT_SUBMISSION.NEVER
          : REPORT_SUBMISSION.EARLIER
  }))
}

/**
 * The reports created from the summary log, which were all created while it
 * was its ledger's latest, each with whether the regulator has its figures.
 *
 * @param {Repositories['reportsRepository']} reportsRepository
 * @param {WasteBalanceLedgerId} ledgerId
 * @param {SummaryLogFileId} fileId
 * @returns {Promise<{ report: MeasuredReport, submission: ReportSubmission }[]>}
 */
const reportsCreatedFrom = async (reportsRepository, ledgerId, fileId) => {
  const periodicReport = await reportsRepository.findPeriodicReport({
    organisationNumber: ledgerId.organisationNumber,
    registrationNumber: ledgerId.registrationNumber,
    year: ledgerId.year
  })
  const placed = await Promise.all(
    Object.values(periodicReport?.reports ?? {})
      .flatMap((periods) => Object.values(periods).flatMap(submissionsIn))
      .map(async ({ id, submission }) => ({
        stored: await reportsRepository.findReportById(id),
        submission
      }))
  )
  return placed
    .filter(({ stored }) => stored.source?.summaryLogId === fileId)
    .map(({ stored, submission }) => ({
      report: {
        id: stored.id,
        year: stored.year,
        cadence: /** @type {MeasuredReport['cadence']} */ (stored.cadence),
        period: stored.period,
        wasteProcessingType: /** @type {string} */ (stored.wasteProcessingType)
      },
      submission
    }))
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
const writeTimesOf = (times) =>
  times.length === 0
    ? null
    : {
        earliest: new Date(Math.min(...times.map(Number))),
        latest: new Date(Math.max(...times.map(Number)))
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
 * @param {TonnageFigures[]} figures
 * @returns {TonnageFigures}
 */
const sumFigures = (figures) => {
  /** @type {TonnageFigures} */
  const sums = {}
  for (const [name, value] of figures.flatMap(Object.entries)) {
    sums[name] = toNumber(add(sums[name] ?? 0, value))
  }
  return sums
}

/**
 * Measures how far the duplicated rows reach: which summary logs hold them,
 * whether each is still its ledger's latest, how their states differ, when
 * the extra states were written, and which reports created from them are
 * overstated. Totals go by whether the regulator has a report's figures, so
 * a period superseded by a submission from the same log counts once in each.
 *
 * @param {DuplicatedRow[]} duplicatedRows
 * @param {Repositories} repositories
 * @returns {Promise<DuplicateRowImpact>}
 */
export const measureDuplicateRowImpact = async (
  duplicatedRows,
  { summaryLogsRepository, reportsRepository, organisationsRepository }
) => {
  const byLog = groupBySummaryLog(duplicatedRows)
  const ledgerIds = byLog.map(([{ ledgerId }]) => ledgerId)
  const toInternalLedgerId = await internalLedgerIds(
    organisationsRepository,
    ledgerIds
  )

  const logs = []
  /** @type {(AffectedReport & { overstatedTonnage: TonnageFigures })[]} */
  const measured = []
  for (const rows of byLog) {
    const [{ fileId, ledgerId }] = rows
    const latest = await summaryLogsRepository.findLatestSubmitted(ledgerId)
    const reports = (
      await reportsCreatedFrom(reportsRepository, ledgerId, fileId)
    ).map(({ report, submission }) => ({
      id: report.id,
      submission,
      ...measureReportOverstatement(report, rows)
    }))
    measured.push(...reports)
    logs.push({
      summaryLogFileId: fileId,
      ledger: toInternalLedgerId(ledgerId),
      duplicatedRows: rows.length,
      stillLatest: latest?.summaryLog.file.id === fileId,
      differingFields: countDifferingFields(rows),
      rowsWithoutLiveState: rows.filter(({ states }) => !findLiveState(states))
        .length,
      extraStatesWritten: writeTimesOf(extraStateWriteTimes(rows)),
      reports: reports.map(({ id, outcome, submission }) => ({
        id,
        outcome,
        submission
      }))
    })
  }

  const countReports = (
    /** @type {AffectedReport[]} */ reports,
    /** @type {ReportOverstatementOutcome} */ outcome
  ) => reports.filter((report) => report.outcome === outcome).length
  const submissionTotals = (/** @type {ReportSubmission} */ submission) => {
    const inGroup = measured.filter(
      (report) => report.submission === submission
    )
    return {
      reports: inGroup.length,
      overstatedReports: countReports(inGroup, REPORT_OVERSTATEMENT.OVERSTATED),
      undeterminedReports: countReports(
        inGroup,
        REPORT_OVERSTATEMENT.UNDETERMINED
      ),
      overstatedTonnage: tonnageBySection(
        sumFigures(
          inGroup
            .filter(
              ({ outcome }) => outcome === REPORT_OVERSTATEMENT.OVERSTATED
            )
            .map((report) => report.overstatedTonnage)
        )
      )
    }
  }

  return {
    logs,
    totals: {
      summaryLogs: logs.length,
      ledgers: new Set(ledgerIds.map(ledgerKey)).size,
      organisations: new Set(
        ledgerIds.map(({ organisationNumber }) => organisationNumber)
      ).size,
      duplicatedRows: duplicatedRows.length,
      stillLatest: logs.filter(({ stillLatest }) => stillLatest).length,
      rowsWithoutLiveState: logs.reduce(
        (sum, log) => sum + log.rowsWithoutLiveState,
        0
      ),
      extraStatesWritten: writeTimesOf(extraStateWriteTimes(duplicatedRows)),
      reports: measured.length,
      overstatedReports: countReports(
        measured,
        REPORT_OVERSTATEMENT.OVERSTATED
      ),
      undeterminedReports: countReports(
        measured,
        REPORT_OVERSTATEMENT.UNDETERMINED
      ),
      bySubmission: {
        [REPORT_SUBMISSION.CURRENT]: submissionTotals(
          REPORT_SUBMISSION.CURRENT
        ),
        [REPORT_SUBMISSION.EARLIER]: submissionTotals(
          REPORT_SUBMISSION.EARLIER
        ),
        [REPORT_SUBMISSION.NEVER]: submissionTotals(REPORT_SUBMISSION.NEVER)
      }
    }
  }
}
