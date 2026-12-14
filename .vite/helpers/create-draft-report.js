import { buildCreateReportParams } from '#reports/repository/contract/test-data.js'

/**
 * Creates a report and leaves it in its initial draft status, then waits
 * until it can be read.
 *
 * @param {import('#reports/repository/port.js').ReportsRepository} reportsRepository
 * @param {Pick<LaggingStores, 'settled'>} laggingStores - the test's lagging stores, which hold the repository's stores
 * @param {Partial<import('#reports/repository/port.js').CreateReportParams>} [overrides]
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

/** @import { LaggingStores } from '#common/helpers/lagging-store.js' */
