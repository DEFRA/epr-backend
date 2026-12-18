import { testAppendEventsBehaviour } from './ledger-contract/appendEvents.contract.js'
import { testFindLedgerHeadBehaviour } from './ledger-contract/findLedgerHead.contract.js'
import { testFindClosingBalanceBehaviour } from './ledger-contract/findClosingBalance.contract.js'
import { testFindLatestSubmissionBehaviour } from './ledger-contract/findLatestSubmission.contract.js'
import { testFindLatestInLedgersBehaviour } from './ledger-contract/findLatestInLedgers.contract.js'
import { testFindEventsByPrnIdAfterBehaviour } from './ledger-contract/findEventsByPrnIdAfter.contract.js'
import { testFindAllInLedgerBehaviour } from './ledger-contract/findAllInLedger.contract.js'
import { testFindLatestSubmittedSummaryLogPerLedgerBehaviour } from './ledger-contract/findLatestSubmittedSummaryLogPerLedger.contract.js'
import { testDeleteAllInLedgerBehaviour } from './ledger-contract/deleteAllInLedger.contract.js'
import { testNumbersBehaviour } from './ledger-contract/numbers.contract.js'
import { testYearBehaviour } from './ledger-contract/year.contract.js'
import { testWriteReadableAtItsVersion } from '#common/helpers/polling/write-readable-at-its-version.contract.js'
import {
  buildLedgerEvent,
  buildLedgerId,
  buildPrnCreatedEvent
} from './ledger-test-helpers.js'

/** @import { LedgerContractContext } from './ledger-test-helpers.js' */

const VERSIONED_LEDGER = buildLedgerId({
  registrationNumber: 'REG-versioned',
  accreditationNumber: 'ACC-versioned'
})

export const testLedgerRepositoryContract = (it) => {
  testAppendEventsBehaviour(it)
  testFindLedgerHeadBehaviour(it)
  testFindClosingBalanceBehaviour(it)
  testFindLatestSubmissionBehaviour(it)
  testFindLatestInLedgersBehaviour(it)
  testFindEventsByPrnIdAfterBehaviour(it)
  testFindAllInLedgerBehaviour(it)
  testFindLatestSubmittedSummaryLogPerLedgerBehaviour(it)
  testDeleteAllInLedgerBehaviour(it)
  testNumbersBehaviour(it)
  testYearBehaviour(it)
  testWriteReadableAtItsVersion(
    it,
    async (/** @type {LedgerContractContext} */ { ledgerRepository }, use) => {
      const repository = await ledgerRepository()
      const [submission, latest] = await repository.appendEvents([
        buildLedgerEvent({ ...VERSIONED_LEDGER, number: 1 }),
        buildPrnCreatedEvent({ ...VERSIONED_LEDGER, number: 2 })
      ])

      const written = {
        version: latest.number,
        latest,
        latestSubmission: submission
      }
      await use({
        written,
        readAt: (minimumVersion) =>
          repository.findLedgerHead(VERSIONED_LEDGER, minimumVersion)
      })
    }
  )
}
