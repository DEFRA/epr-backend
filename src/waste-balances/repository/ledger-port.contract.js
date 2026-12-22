import { describe, expect } from 'vitest'

import { errorCodes } from '#common/enums/error-codes.js'

import { testAppendEventsBehaviour } from './ledger-contract/appendEvents.contract.js'
import { testFindLedgerHeadBehaviour } from './ledger-contract/findLedgerHead.contract.js'
import { testFindClosingBalanceBehaviour } from './ledger-contract/findClosingBalance.contract.js'
import { testFindLatestSubmissionBehaviour } from './ledger-contract/findLatestSubmission.contract.js'
import { testFindLatestInLedgersBehaviour } from './ledger-contract/findLatestInLedgers.contract.js'
import { testFindEventsByPrnIdAfterBehaviour } from './ledger-contract/findEventsByPrnIdAfter.contract.js'
import { testFindPrnIdsInLedgerAfterBehaviour } from './ledger-contract/findPrnIdsInLedgerAfter.contract.js'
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

/** @typedef {import('./ledger-port.js').WasteBalanceLedgerRepository} WasteBalanceLedgerRepository */
/** @typedef {import('./ledger-port.js').LedgerEvent} LedgerEvent */

/**
 * Each read of one ledger, given the versioned ledger, and its answer once a
 * submission and then a note's creation have been written to it.
 *
 * @type {Record<string, {
 *   readAt: (repository: WasteBalanceLedgerRepository, minimumVersion: number) => Promise<{ version: number }>,
 *   answer: (submission: LedgerEvent, created: LedgerEvent) => unknown
 * }>}
 */
const READS_OF_ONE_LEDGER = {
  findLedgerHead: {
    readAt: (repository, minimumVersion) =>
      repository.findLedgerHead(VERSIONED_LEDGER, { minimumVersion }),
    answer: (submission, created) => ({
      latest: created,
      latestSubmission: submission
    })
  },
  findClosingBalance: {
    readAt: (repository, minimumVersion) =>
      repository.findClosingBalance(VERSIONED_LEDGER, { minimumVersion }),
    answer: (_submission, created) => created.closingBalance
  },
  findLatestSubmission: {
    readAt: (repository, minimumVersion) =>
      repository.findLatestSubmission(VERSIONED_LEDGER, { minimumVersion }),
    answer: (submission) => submission
  },
  findEventsByPrnIdAfter: {
    readAt: (repository, minimumVersion) =>
      repository.findEventsByPrnIdAfter(VERSIONED_LEDGER, 'prn-1', 0, {
        minimumVersion
      }),
    answer: (_submission, created) => [created]
  },
  findPrnIdsInLedgerAfter: {
    readAt: (repository, minimumVersion) =>
      repository.findPrnIdsInLedgerAfter(VERSIONED_LEDGER, 0, {
        minimumVersion
      }),
    answer: () => ['prn-1']
  },
  findAllInLedger: {
    readAt: (repository, minimumVersion) =>
      repository.findAllInLedger(VERSIONED_LEDGER, { minimumVersion }),
    answer: (submission, created) => [submission, created]
  }
}

export const testLedgerRepositoryContract = (it) => {
  testAppendEventsBehaviour(it)
  testFindLedgerHeadBehaviour(it)
  testFindClosingBalanceBehaviour(it)
  testFindLatestSubmissionBehaviour(it)
  testFindLatestInLedgersBehaviour(it)
  testFindEventsByPrnIdAfterBehaviour(it)
  testFindPrnIdsInLedgerAfterBehaviour(it)
  testFindAllInLedgerBehaviour(it)
  testFindLatestSubmittedSummaryLogPerLedgerBehaviour(it)
  testDeleteAllInLedgerBehaviour(it)
  testNumbersBehaviour(it)
  testYearBehaviour(it)

  for (const [read, { readAt, answer }] of Object.entries(
    READS_OF_ONE_LEDGER
  )) {
    describe(`${read}`, () => {
      it('throws a consistency timeout when the ledger does not reach the minimum version', async (/** @type {LedgerContractContext} */ {
        ledgerRepository
      }) => {
        const repository = await ledgerRepository()
        await repository.appendEvents([
          buildLedgerEvent({ ...VERSIONED_LEDGER, number: 1 })
        ])

        await expect(readAt(repository, 2)).rejects.toMatchObject({
          isBoom: true,
          code: errorCodes.consistencyTimeout,
          output: { statusCode: 500 }
        })
      })

      testWriteReadableAtItsVersion(
        it,
        async (
          /** @type {LedgerContractContext} */ { ledgerRepository },
          use
        ) => {
          const repository = await ledgerRepository()
          const [submission, created] = await repository.appendEvents([
            buildLedgerEvent({ ...VERSIONED_LEDGER, number: 1 }),
            buildPrnCreatedEvent({ ...VERSIONED_LEDGER, number: 2 })
          ])

          /** @type {import('./ledger-port.js').AtVersion<unknown>} */
          const written = {
            version: created.number,
            value: answer(submission, created)
          }
          await use({
            written,
            readAt: (minimumVersion) => readAt(repository, minimumVersion)
          })
        }
      )
    })
  }
}
