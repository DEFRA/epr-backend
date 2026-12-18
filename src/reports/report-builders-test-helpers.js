import { REPORT_STATUS, REPORT_STATUS_SLOT } from './domain/report-status.js'
import { buildCreateReportParams } from './repository/contract/test-data.js'

/** @import { LaggingStores } from '#common/helpers/lagging-store.js' */
/** @import { CreateReportBase, CreateReportParams, ReportsRepository, UserSummary } from './repository/port.js' */
/** @import { Cadence } from './domain/cadence.js' */

/** @type {UserSummary} */
const AUTHOR = { id: 'user-1', name: 'Jane Smith', position: 'Officer' }

/**
 * Creates a report and leaves it in its initial draft status, then waits
 * until it can be read.
 *
 * @param {ReportsRepository} reportsRepository
 * @param {Pick<LaggingStores, 'settled'>} laggingStores - the test's lagging stores, which hold the repository's stores
 * @param {Partial<CreateReportParams>} [overrides]
 * @returns {Promise<string>} the created report id
 */
export async function createDraftReport(
  reportsRepository,
  laggingStores,
  overrides = {}
) {
  const { id } = await reportsRepository.createReport(
    buildCreateReportParams(overrides)
  )
  await laggingStores.settled()
  return id
}

/**
 * Creates an in-flight (in_progress) report, i.e. a draft that has not been
 * submitted. Mirrors buildSubmittedReport for the pre-submission case so tests
 * seed drafts through a builder rather than a raw createReport call. It waits
 * until the draft can be read.
 *
 * @param {ReportsRepository} reportsRepository
 * @param {Pick<LaggingStores, 'settled'>} laggingStores - the test's lagging stores, which hold the repository's stores
 * @param {Partial<CreateReportParams>} [overrides]
 * @returns {Promise<string>} the draft report id
 */
export async function buildDraftReport(
  reportsRepository,
  laggingStores,
  overrides = {}
) {
  return createDraftReport(reportsRepository, laggingStores, {
    changedBy: AUTHOR,
    ...overrides
  })
}

/**
 * Creates a report and advances it to submitted status via ready_to_submit,
 * then waits until the submitted report can be read.
 *
 * @param {ReportsRepository} reportsRepository
 * @param {Pick<LaggingStores, 'settled'>} laggingStores - the test's lagging stores, which hold the repository's stores
 * @param {Partial<CreateReportParams>} [overrides]
 * @returns {Promise<string>} the submitted report id
 */
export async function buildSubmittedReport(
  reportsRepository,
  laggingStores,
  overrides = {}
) {
  const { id } = await reportsRepository.createReport(
    buildCreateReportParams({ changedBy: AUTHOR, ...overrides })
  )
  await reportsRepository.updateReportStatus({
    reportId: id,
    version: 1,
    status: REPORT_STATUS.READY_TO_SUBMIT,
    slot: REPORT_STATUS_SLOT.READY,
    changedBy: AUTHOR
  })
  await reportsRepository.updateReportStatus({
    reportId: id,
    version: 2,
    status: REPORT_STATUS.SUBMITTED,
    slot: REPORT_STATUS_SLOT.SUBMITTED,
    changedBy: AUTHOR,
    submissionDeclaredBy: 'Test User'
  })
  await laggingStores.settled()
  return id
}

/**
 * Submits a report and then unsubmits it, leaving it in ready_to_submit with its
 * submitted slot (submittedAt/submittedBy) retained. Models a service maintainer
 * reverting a submitted period for correction, with no newer submission.
 *
 * The current version is read back before the unsubmit rather than assumed, so
 * this does not depend on how many status updates buildSubmittedReport performs.
 * It waits until the unsubmitted report can be read.
 *
 * @param {ReportsRepository} reportsRepository
 * @param {Pick<LaggingStores, 'settled'>} laggingStores - the test's lagging stores, which hold the repository's stores
 * @param {Partial<CreateReportParams>} [overrides]
 * @returns {Promise<string>} the report id
 */
export async function buildUnsubmittedReport(
  reportsRepository,
  laggingStores,
  overrides = {}
) {
  const id = await buildSubmittedReport(
    reportsRepository,
    laggingStores,
    overrides
  )
  const { version } = await reportsRepository.findReportById(id)
  await reportsRepository.updateReportStatus({
    reportId: id,
    version,
    status: REPORT_STATUS.READY_TO_SUBMIT,
    slot: REPORT_STATUS_SLOT.UNSUBMITTED,
    changedBy: AUTHOR
  })
  await laggingStores.settled()
  return id
}

/**
 * Seeds the resubmission-in-progress scenario both CSV feeds must handle:
 * submission 1 submitted, with an in-flight submission 2 draft sitting over it.
 * Both projections must keep showing submission 1's figures until submission 2
 * is itself submitted.
 *
 * The identity fields apply to both submissions; any further content (e.g. prn,
 * supportingInformation) is set on the submitted report, so tests can assert
 * those fields survive the in-flight draft.
 *
 * @param {ReportsRepository} reportsRepository
 * @param {Pick<LaggingStores, 'settled'>} laggingStores - the test's lagging stores, which hold the repository's stores
 * @param {{
 *   organisationNumber: import('#domain/organisations/numbers.js').OrganisationNumber,
 *   registrationNumber: import('#domain/organisations/numbers.js').RegistrationNumber,
 *   year: number,
 *   cadence: Cadence,
 *   period: number
 * } & Partial<CreateReportBase>} params
 */
export async function seedInFlightResubmission(
  reportsRepository,
  laggingStores,
  params
) {
  const {
    organisationNumber,
    registrationNumber,
    year,
    cadence,
    period,
    ...content
  } = params
  const identity = {
    organisationNumber,
    registrationNumber,
    year,
    cadence,
    period
  }
  await buildSubmittedReport(reportsRepository, laggingStores, {
    ...identity,
    ...content
  })
  await buildDraftReport(reportsRepository, laggingStores, {
    ...identity,
    submissionNumber: 2
  })
}
