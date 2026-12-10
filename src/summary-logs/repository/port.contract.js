import { testFindBehaviour } from './contract/find.contract.js'
import { testInsertBehaviour } from './contract/insert.contract.js'
import { testUpdateBehaviour } from './contract/update.contract.js'
import { testOptimisticConcurrency } from './contract/optimistic-concurrency.contract.js'
import { testTransitionToSubmittingExclusive } from './contract/transition-to-submitting-exclusive.contract.js'
import { testExpiresAtBehaviour } from './contract/expires-at.contract.js'
import { testFindAllSummaryLogStatsByRegistration } from './contract/find-all-stats.contract.js'
import { testGetDownloadUrlBehaviour } from './contract/get-download-url.contract.js'
import { testFindByNaturalKey } from './contract/find-by-natural-key.contract.js'
import { testReadAccreditation } from './contract/read-accreditation.contract.js'
import { randomUUID } from 'node:crypto'
import {
  SUMMARY_LOG_STATUS,
  transitionStatus
} from '#domain/summary-logs/status.js'
import { testWriteReadableAtItsVersion } from '#common/helpers/polling/write-readable-at-its-version.contract.js'
import { summaryLogFactory } from './contract/test-data.js'
import { seedSummaryLog } from './contract/test-helpers.js'

export const testSummaryLogsRepositoryContract = (repositoryFactory) => {
  describe('summary logs repository contract', () => {
    testFindBehaviour(repositoryFactory)
    testInsertBehaviour(repositoryFactory)
    testUpdateBehaviour(repositoryFactory)
    testOptimisticConcurrency(repositoryFactory)
    testTransitionToSubmittingExclusive(repositoryFactory)
    testExpiresAtBehaviour(repositoryFactory)
    testFindAllSummaryLogStatsByRegistration(repositoryFactory)
    testGetDownloadUrlBehaviour(repositoryFactory)
    testFindByNaturalKey(repositoryFactory)
    testReadAccreditation(repositoryFactory)
    testWriteReadableAtItsVersion(
      repositoryFactory,
      async ({ summaryLogsRepository: repository }, use) => {
        const id = `contract-readable-${randomUUID()}`
        const summaryLog = summaryLogFactory.validating()
        await seedSummaryLog(repository, id, summaryLog)

        const { version } = await repository.update(
          id,
          1,
          transitionStatus(summaryLog, SUMMARY_LOG_STATUS.VALIDATED)
        )
        await use({
          version,
          readAt: (minimumVersion) => repository.findById(id, minimumVersion)
        })
      }
    )
  })
}
