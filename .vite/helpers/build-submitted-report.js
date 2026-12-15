import { REPORT_STATUS } from '#reports/domain/report-status.js'
import { buildCreateReportParams } from '#reports/repository/contract/test-data.js'

const SUBMITTER = { id: 'user-1', name: 'Jane Smith', position: 'Officer' }

/**
 * Creates a report and advances it to submitted status via ready_to_submit,
 * then waits until the submitted report can be read.
 *
 * @param {import('#reports/repository/port.js').ReportsRepository} reportsRepository
 * @param {Pick<LaggingStores, 'settled'>} laggingStores - the test's lagging stores, which hold the repository's stores
 * @param {Partial<import('#reports/repository/port.js').CreateReportParams>} [overrides]
 * @returns {Promise<string>} the submitted report id
 */
export async function buildSubmittedReport(
  reportsRepository,
  laggingStores,
  overrides = {}
) {
  const { id } = await reportsRepository.createReport(
    buildCreateReportParams({ changedBy: SUBMITTER, ...overrides })
  )
  await reportsRepository.updateReportStatus({
    reportId: id,
    version: 1,
    status: REPORT_STATUS.READY_TO_SUBMIT,
    slot: 'ready',
    changedBy: SUBMITTER
  })
  await reportsRepository.updateReportStatus({
    reportId: id,
    version: 2,
    status: REPORT_STATUS.SUBMITTED,
    slot: 'submitted',
    changedBy: SUBMITTER,
    submissionDeclaredBy: 'Test User'
  })
  await laggingStores.settled()
  return id
}

/** @import { LaggingStores } from '#common/helpers/lagging-store.js' */
