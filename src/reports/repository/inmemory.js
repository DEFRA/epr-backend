import { createLaggingStores } from '#common/helpers/lagging-store.js'
import { conflict } from '#common/helpers/logging/cdp-boom.js'
import {
  ACTIVE_REPORT_STATUSES,
  REPORT_STATUS
} from '#reports/domain/report-status.js'
import { periodKey } from '#reports/domain/period-key.js'
import { errorCodes } from '#reports/enums/error-codes.js'
import {
  latestSubmissionPerPeriod,
  mapReport,
  prepareCreateReportParams,
  toFlaggedReport,
  transformToPeriodicReports
} from '#root/reports/repository/helpers.js'
import Boom from '@hapi/boom'
import {
  validateCreateReport,
  validateDeleteReportParams,
  validateFindPeriodicReport,
  validateFindPeriodicReportsForYear,
  validateFindReportById,
  validateHasReportSubmittedSince,
  validateMarkActiveReportsStale,
  validateMarkActiveReportsStaleForPrnCancellation,
  validateMarkSubmittedReportsRequiringResubmission,
  validateMarkSubmittedReportRequiringResubmissionByOperator,
  validateUpdateReport,
  validateUpdateReportStatus
} from './validation.js'

/** @import { Year } from '#common/helpers/dates/year.js' */
/** @import { LaggingStore, LaggingStores } from '#common/helpers/lagging-store.js' */
/** @import { OrganisationNumber, RegistrationNumber } from '#domain/organisations/numbers.js' */

/**
 * @import {
 *   CreateReportParams,
 *   DeleteReportParams,
 *   FindPeriodicReportParams,
 *   MarkSubmittedReportRequiringResubmissionResult,
 *   MarkSubmittedReportsRequiringResubmissionParams,
 *   PeriodicReport,
 *   RegistrationKey,
 *   Report,
 *   ReportsRepositoryFactory,
 *   UpdateReportParams,
 *   UpdateReportStatusParams
 * } from './port.js'
 */

/** @typedef {LaggingStore<Map<string, Object>>} ReportsStore */

/**
 * Finds the active (non-submitted) report matching a specific period criteria.
 * @param {Map<string, Report>} reports - A Map where values are report objects.
 * @param {object} criteria - The unique identifiers for the report criteria.
 * @param {OrganisationNumber} criteria.organisationNumber
 * @param {RegistrationNumber} criteria.registrationNumber
 * @param {Year} criteria.year - The reporting year.
 * @param {string} criteria.cadence - The reporting frequency (e.g., 'MONTHLY').
 * @param {number} criteria.period - The specific period index.
 * @param {number} [criteria.submissionNumber] - Optional submission number; when provided narrows the match to that slot.
 * @returns {object|undefined} The matching report object, or undefined if none found.
 */
const findActiveBySlot = (reports, criteria) => {
  const slotKeys = Object.keys(criteria)

  return [...reports.values()].find(
    (r) =>
      slotKeys.every((key) => r[key] === criteria[key]) &&
      r.status.currentStatus !== REPORT_STATUS.SUBMITTED
  )
}

/**
 * @param {ReportsStore} store
 * @param {CreateReportParams} params
 * @returns {Promise<Report>}
 */
const createReport = async (store, params) => {
  const validated = validateCreateReport(params)
  const {
    organisationNumber,
    registrationNumber,
    year,
    cadence,
    period,
    submissionNumber
  } = validated

  const conflictBoom = () =>
    conflict(
      `An active report already exists for cadence ${cadence} and period ${period}`,
      errorCodes.reportAlreadyExists,
      {
        event: {
          action: 'create_report',
          reason: `cadence=${cadence} period=${period} submissionNumber=${submissionNumber}`
        }
      }
    )

  // Mirror compound unique index: no active report for this exact submission slot
  const existingSlot = findActiveBySlot(store.primary, {
    organisationNumber,
    registrationNumber,
    year,
    cadence,
    period,
    submissionNumber
  })
  if (existingSlot) {
    throw conflictBoom()
  }

  // Mirror partial unique index: no active draft for this period slot regardless of submissionNumber
  const activeDraft = findActiveBySlot(store.primary, {
    organisationNumber,
    registrationNumber,
    year,
    cadence,
    period
  })
  if (activeDraft) {
    throw conflictBoom()
  }
  const report = prepareCreateReportParams(validated)
  store.write((primary) => primary.set(report.id, report))
  return structuredClone(report)
}

/**
 * @param {ReportsStore} store
 * @param {UpdateReportParams} params
 * @returns {Promise<Report>}
 */
const updateReport = async (store, params) => {
  const validated = validateUpdateReport(params)
  const { reportId, version, fields } = validated

  const existing = store.primary.get(reportId)

  if (!existing) {
    throw Boom.notFound(`Report not found: ${reportId}`)
  }

  if (existing.version !== version) {
    throw Boom.conflict(
      `Version conflict: expected version ${version} for report ${reportId}`
    )
  }

  const updated = { ...existing, ...fields, version: existing.version + 1 }
  if (fields.exportActivity !== undefined) {
    updated.exportActivity = {
      ...existing.exportActivity,
      ...fields.exportActivity
    }
  }
  store.write((primary) => primary.set(reportId, updated))
  return mapReport(structuredClone(updated))
}

/**
 * @param {ReportsStore} store
 * @param {UpdateReportStatusParams} params
 * @returns {Promise<Report>}
 */
const updateReportStatus = async (store, params) => {
  const { slot, ...statusParams } = params
  const { reportId, version, status, changedBy, submissionDeclaredBy } =
    validateUpdateReportStatus(statusParams)

  const existing = store.primary.get(reportId)

  if (!existing) {
    throw Boom.notFound(`Report not found: ${reportId}`)
  }

  if (existing.version !== version) {
    throw Boom.conflict(
      `Version conflict: expected version ${version} for report ${reportId}`
    )
  }

  const now = new Date().toISOString()
  const slotValue =
    submissionDeclaredBy === undefined
      ? { at: now, by: changedBy }
      : { at: now, by: changedBy, declaredBy: submissionDeclaredBy }

  const updated = {
    ...existing,
    version: existing.version + 1,
    status: {
      ...existing.status,
      currentStatus: status,
      currentStatusAt: now,
      [slot]: slotValue,
      history: [...existing.status.history, { status, at: now, by: changedBy }]
    }
  }

  store.write((primary) => primary.set(reportId, updated))
  return mapReport(structuredClone(updated))
}

/**
 * Hard-deletes the report identified by the given period slot and submissionNumber.
 *
 * @param {ReportsStore} store
 * @param {DeleteReportParams} params
 * @returns {Promise<void>}
 */
const deleteReport = async (store, params) => {
  const validated = validateDeleteReportParams(params)
  const {
    organisationNumber,
    registrationNumber,
    year,
    cadence,
    period,
    submissionNumber
  } = validated

  const report = [...store.primary.values()].find(
    (r) =>
      r.organisationNumber === organisationNumber &&
      r.registrationNumber === registrationNumber &&
      r.year === year &&
      r.cadence === cadence &&
      r.period === period &&
      r.submissionNumber === submissionNumber
  )

  if (!report) {
    throw Boom.notFound(
      `No report found for cadence ${cadence} and period ${period}`
    )
  }

  store.write((primary) => primary.delete(report.id))
}

/**
 * @param {Map<string, Object>} reports
 * @param {string} reportId
 * @returns {Promise<Report>}
 */
const findReportById = async (reports, reportId) => {
  const validatedId = validateFindReportById(reportId)
  const report = reports.get(validatedId)
  if (!report) {
    throw Boom.notFound(`Report not found: ${validatedId}`)
  }
  return mapReport(structuredClone(report))
}

/**
 * @param {Object} report
 * @param {RegistrationKey} key
 * @returns {boolean}
 */
const isForRegistration = (
  report,
  { organisationNumber, registrationNumber }
) =>
  report.organisationNumber === organisationNumber &&
  report.registrationNumber === registrationNumber

/**
 * @param {Map<string, Object>} reports
 * @param {FindPeriodicReportParams} params
 * @returns {Promise<PeriodicReport | null>}
 */
const findPeriodicReport = async (reports, params) => {
  const key = validateFindPeriodicReport(params)

  const matching = [...reports.values()].filter(
    (r) => isForRegistration(r, key) && r.year === key.year
  )

  const [periodicReport = null] = transformToPeriodicReports(matching)
  return structuredClone(periodicReport)
}

/**
 * Returns all periodic reports across every org/registration, with
 * submittedAt/submittedBy embedded in each ReportSummary.
 *
 * @param {Map<string, Object>} reports
 * @returns {Promise<PeriodicReport[]>}
 */
const findAllPeriodicReports = async (reports) => {
  const allDocs = [...reports.values()]
  return transformToPeriodicReports(allDocs)
}

/**
 * @param {Map<string, Object>} reports
 * @param {import('./port.js').FindPeriodicReportsForYearParams} params
 * @returns {Promise<PeriodicReport[]>}
 */
const findPeriodicReportsForYear = async (reports, params) => {
  const { year } = validateFindPeriodicReportsForYear(params)
  return transformToPeriodicReports(
    [...reports.values()].filter((r) => r.year === year)
  )
}

/**
 * Flags every report that `isToFlag` picks out on the primary, as a
 * conditional write does, and returns each report as the write left it. The
 * result comes from the write, never from a read that could lag behind it.
 *
 * @param {ReportsStore} store
 * @param {(report: Report) => boolean} isToFlag
 * @param {(report: Report) => Report} flag
 * @returns {Report[]}
 */
const flagReports = (store, isToFlag, flag) =>
  store.write((primary) => {
    /** @type {Report[]} */
    const flagged = []
    for (const [id, report] of primary) {
      if (isToFlag(report)) {
        const updated = { ...flag(report), version: report.version + 1 }
        primary.set(id, updated)
        flagged.push(structuredClone(updated))
      }
    }
    return flagged
  })

/**
 * @param {ReportsStore} store
 * @param {import('./port.js').MarkActiveReportsStaleForSummaryLogParams} params
 * @returns {Promise<import('./port.js').MarkReportStaleResult[]>}
 */
const markActiveReportsStaleForSummaryLog = async (store, params) => {
  const {
    organisationNumber,
    registrationNumber,
    year,
    summaryLogId,
    uploadedAt
  } = validateMarkActiveReportsStale(params)

  const key = { organisationNumber, registrationNumber }
  const summaryLogChanged = { uploadedAt, summaryLogId }

  const flagged = flagReports(
    store,
    (report) =>
      isForRegistration(report, key) &&
      report.year === year &&
      ACTIVE_REPORT_STATUSES.has(report.status.currentStatus) &&
      !report.stale?.summaryLogChanged &&
      report.source?.summaryLogId !== summaryLogId,
    (report) => ({
      ...report,
      stale: { ...report.stale, summaryLogChanged }
    })
  )

  return flagged.map((report) => ({
    ...toFlaggedReport(report),
    stale: { summaryLogChanged }
  }))
}

/**
 * Whether `report` occupies the given org/reg/period slot, irrespective of
 * status.
 *
 * @param {Object} report
 * @param {RegistrationKey & { year: Year, cadence: string, period: number }} slot
 * @returns {boolean}
 */
const isReportInPeriodSlot = (report, slot) =>
  isForRegistration(report, slot) &&
  report.year === slot.year &&
  report.cadence === slot.cadence &&
  report.period === slot.period

/**
 * Whether `report` is active and not yet flagged stale for a PRN
 * cancellation (first cancellation wins; later ones are no-ops here).
 *
 * @param {Object} report
 * @returns {boolean}
 */
const isUnflaggedForPrnCancellation = (report) =>
  ACTIVE_REPORT_STATUSES.has(report.status.currentStatus) &&
  !report.stale?.prnCancelled

/**
 * Whether `report` is the active report matching the given org/reg/period
 * slot and not yet flagged stale for a PRN cancellation.
 *
 * @param {Object} report
 * @param {RegistrationKey & { year: Year, cadence: string, period: number }} criteria
 * @returns {boolean}
 */
const isActiveReportForPrnCancellationSlot = (report, criteria) =>
  isReportInPeriodSlot(report, criteria) &&
  isUnflaggedForPrnCancellation(report)

/**
 * Marks the active (in_progress / ready_to_submit) report for the given
 * org/reg/period as stale for a PRN cancellation. Skips it if already
 * flagged for this `prnId` (retry-safe). At most one active report can match
 * — reporting periods don't overlap, and only one active draft can exist per
 * period — so this returns zero or one result.
 *
 * @param {ReportsStore} store
 * @param {import('./port.js').MarkActiveReportsStaleForPrnCancellationParams} params
 * @returns {Promise<import('./port.js').MarkReportStaleResult[]>}
 */
const markActiveReportsStaleForPrnCancellation = async (store, params) => {
  const {
    organisationNumber,
    registrationNumber,
    year,
    cadence,
    period,
    prnId,
    occurredAt
  } = validateMarkActiveReportsStaleForPrnCancellation(params)

  const prnCancelled = { occurredAt, prnId }
  const slot = { organisationNumber, registrationNumber, year, cadence, period }

  const flagged = flagReports(
    store,
    (report) => isActiveReportForPrnCancellationSlot(report, slot),
    (report) => ({
      ...report,
      stale: { ...report.stale, prnCancelled }
    })
  )

  return flagged.map((report) => ({
    ...toFlaggedReport(report),
    stale: { prnCancelled }
  }))
}

/**
 * @param {ReportsStore} store
 * @param {MarkSubmittedReportsRequiringResubmissionParams} params
 * @returns {Promise<MarkSubmittedReportRequiringResubmissionResult[]>}
 */
const markSubmittedReportsRequiringResubmission = async (
  store,
  { organisationNumber, registrationNumber, summaryLogId, uploadedAt, periods }
) => {
  validateMarkSubmittedReportsRequiringResubmission({
    organisationNumber,
    registrationNumber,
    summaryLogId,
    uploadedAt,
    periods
  })

  const closedPeriodRestated = { uploadedAt, summaryLogId }

  const wantedPeriods = new Set(periods.map(periodKey))

  const submitted = /** @type {Report[]} */ ([
    ...store.secondary().values()
  ]).filter(
    (r) =>
      isForRegistration(r, { organisationNumber, registrationNumber }) &&
      r.status.currentStatus === REPORT_STATUS.SUBMITTED &&
      wantedPeriods.has(periodKey(r))
  )

  const latestIds = new Set(
    latestSubmissionPerPeriod(submitted).map((report) => report.id)
  )

  const flagged = flagReports(
    store,
    (report) =>
      latestIds.has(report.id) &&
      report.status.currentStatus === REPORT_STATUS.SUBMITTED &&
      report.resubmissionRequired?.closedPeriodRestated?.summaryLogId !==
        summaryLogId,
    (report) => ({
      ...report,
      resubmissionRequired: {
        ...report.resubmissionRequired,
        closedPeriodRestated
      }
    })
  )

  return flagged.map((report) => ({
    ...toFlaggedReport(report),
    resubmissionRequired: { closedPeriodRestated }
  }))
}

/**
 * Whether `report` exactly matches the given org/reg/period/submissionNumber
 * natural key, irrespective of status.
 *
 * @param {Object} report
 * @param {RegistrationKey & { year: Year, cadence: string, period: number, submissionNumber: number }} key
 * @returns {boolean}
 */
const isReportAtSubmissionSlot = (report, key) =>
  isReportInPeriodSlot(report, key) &&
  report.submissionNumber === key.submissionNumber

/**
 * Flags the exact report identified by `submissionNumber` as requiring
 * resubmission at the operator's own request. Mirrors mongodb.js's
 * conditional write, returning the report as written, or `null` when nothing
 * matched.
 *
 * @param {ReportsStore} store
 * @param {import('./port.js').MarkSubmittedReportRequiringResubmissionByOperatorParams} params
 * @returns {Promise<import('./port.js').ReportRequiringResubmission | null>}
 */
const markSubmittedReportRequiringResubmissionByOperator = async (
  store,
  params
) => {
  const {
    organisationNumber,
    registrationNumber,
    year,
    cadence,
    period,
    submissionNumber,
    requestedBy,
    requestedAt
  } = validateMarkSubmittedReportRequiringResubmissionByOperator(params)

  const naturalKey = {
    organisationNumber,
    registrationNumber,
    year,
    cadence,
    period,
    submissionNumber
  }

  const operatorRequested = { requestedAt, requestedBy }

  const match = [...store.primary].find(([, r]) =>
    isReportAtSubmissionSlot(r, naturalKey)
  )

  const isEligible =
    match?.[1].status.currentStatus === REPORT_STATUS.SUBMITTED &&
    !match[1].resubmissionRequired?.operatorRequested

  if (!isEligible || !match) {
    return null
  }

  const [id, report] = match

  const updated = {
    ...report,
    resubmissionRequired: { ...report.resubmissionRequired, operatorRequested },
    version: report.version + 1
  }
  store.write((primary) => primary.set(id, updated))

  return mapReport(structuredClone(updated))
}

/**
 * Returns true when any report for the org/reg/year was submitted strictly
 * after `since`. SUBMITTED is terminal and each submission is a distinct
 * document, so the denormalised `status.submitted` slot is the single
 * submission instant.
 *
 * @param {Map<string, Object>} reports
 * @param {import('./port.js').HasReportSubmittedSinceParams} params
 * @returns {Promise<boolean>}
 */
const hasReportSubmittedSince = async (reports, params) => {
  const { organisationNumber, registrationNumber, year, since } =
    validateHasReportSubmittedSince(params)
  // Both `at` and `since` are canonical `new Date().toISOString()` values, so a
  // lexical compare tracks chronological order (the ISO invariant this codebase
  // relies on throughout).
  return [...reports.values()].some(
    (report) =>
      isForRegistration(report, { organisationNumber, registrationNumber }) &&
      report.year === year &&
      report.status.submitted?.at > since
  )
}

/**
 * Create an in-memory reports repository, whose reads lag every write as
 * reads from a MongoDB secondary do. `initialReports` can be read straight
 * away.
 *
 * @param {Map<string, Object>} [initialReports]
 * @param {LaggingStores} [laggingStores] - the test's lagging stores, which it
 *   releases to let the reads catch up
 * @returns {ReportsRepositoryFactory}
 */
export const createInMemoryReportsRepository = (
  initialReports = new Map(),
  laggingStores = createLaggingStores()
) => {
  /** @type {ReportsStore} */
  const store = laggingStores.createStore(initialReports)

  return () => ({
    createReport: (params) => createReport(store, params),
    updateReport: (params) => updateReport(store, params),
    updateReportStatus: (params) => updateReportStatus(store, params),
    deleteReport: (params) => deleteReport(store, params),
    findReportById: (reportId) => findReportById(store.secondary(), reportId),
    findPeriodicReport: (params) =>
      findPeriodicReport(store.secondary(), params),
    findAllPeriodicReports: () => findAllPeriodicReports(store.secondary()),
    findPeriodicReportsForYear: (params) =>
      findPeriodicReportsForYear(store.secondary(), params),
    markActiveReportsStaleForSummaryLog: (params) =>
      markActiveReportsStaleForSummaryLog(store, params),
    markActiveReportsStaleForPrnCancellation: (params) =>
      markActiveReportsStaleForPrnCancellation(store, params),
    markSubmittedReportsRequiringResubmission: (params) =>
      markSubmittedReportsRequiringResubmission(store, params),
    markSubmittedReportRequiringResubmissionByOperator: (params) =>
      markSubmittedReportRequiringResubmissionByOperator(store, params),
    hasReportSubmittedSince: (params) =>
      hasReportSubmittedSince(store.secondary(), params)
  })
}
