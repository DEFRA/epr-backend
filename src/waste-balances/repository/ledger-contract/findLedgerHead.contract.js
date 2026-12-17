/** @import { LedgerContractContext } from '../ledger-test-helpers.js' */
import { describe, beforeEach, expect } from 'vitest'

import { errorCodes } from '#common/enums/error-codes.js'
import { toSummaryLogFileId } from '#summary-logs/domain/ids.js'
import { anotherOrganisationNumber } from '#waste-records/test-support.js'

import {
  buildLedgerEvent,
  buildLedgerId,
  buildPrnCreatedEvent,
  seedLedgerEvents
} from '../ledger-test-helpers.js'

const LEDGER = buildLedgerId({
  registrationNumber: 'REG-head',
  accreditationNumber: 'ACC-head'
})

/**
 * @param {number} number
 * @param {string} summaryLogId
 * @param {import('../ledger-schema.js').WasteBalanceLedgerId} [ledgerId]
 */
const submission = (number, summaryLogId, ledgerId = LEDGER) =>
  buildLedgerEvent({
    ...ledgerId,
    number,
    payload: {
      summaryLogId: toSummaryLogFileId(summaryLogId),
      creditTotal: 100
    }
  })

export const testFindLedgerHeadBehaviour = (it) => {
  describe('findLedgerHead', () => {
    /** @type {import('../ledger-port.js').WasteBalanceLedgerRepository} */
    let repository
    /** @type {{ settled: () => Promise<void> }} */
    let laggingStores

    beforeEach(
      async (
        /** @type {LedgerContractContext} */ {
          ledgerRepository,
          laggingStores: testLaggingStores
        }
      ) => {
        repository = await ledgerRepository()
        laggingStores = testLaggingStores
      }
    )

    it('returns null when the ledger is empty', async () => {
      expect(await repository.findLedgerHead(LEDGER)).toBeNull()
    })

    it('returns the latest event, its number as the version, and the latest submission before it', async () => {
      const [, latestSubmission, , latest] = await seedLedgerEvents(
        repository,
        laggingStores,
        [
          submission(1, 'log-1'),
          submission(2, 'log-2'),
          buildPrnCreatedEvent({ ...LEDGER, number: 3 }),
          buildPrnCreatedEvent({ ...LEDGER, number: 4 })
        ]
      )

      expect(await repository.findLedgerHead(LEDGER)).toEqual({
        version: 4,
        latest,
        latestSubmission
      })
    })

    it('returns the latest submission when other kinds of event come between submissions', async () => {
      const [, , latestSubmission, latest] = await seedLedgerEvents(
        repository,
        laggingStores,
        [
          submission(1, 'log-1'),
          buildPrnCreatedEvent({ ...LEDGER, number: 2 }),
          submission(3, 'log-3'),
          buildPrnCreatedEvent({ ...LEDGER, number: 4 })
        ]
      )

      expect(await repository.findLedgerHead(LEDGER)).toEqual({
        version: 4,
        latest,
        latestSubmission
      })
    })

    it('returns one event as both when the latest event is a submission', async () => {
      const [, latest] = await seedLedgerEvents(repository, laggingStores, [
        submission(1, 'log-1'),
        submission(2, 'log-2')
      ])

      expect(await repository.findLedgerHead(LEDGER)).toEqual({
        version: 2,
        latest,
        latestSubmission: latest
      })
    })

    it('returns no submission when the ledger has none', async () => {
      const [latest] = await seedLedgerEvents(repository, laggingStores, [
        buildPrnCreatedEvent({ ...LEDGER, number: 1 })
      ])

      expect(await repository.findLedgerHead(LEDGER)).toEqual({
        version: 1,
        latest,
        latestSubmission: null
      })
    })

    it('reads no event from another ledger', async () => {
      await seedLedgerEvents(repository, laggingStores, [
        submission(1, 'log-1'),
        submission(2, 'log-2')
      ])
      const otherLedger = buildLedgerId({
        registrationNumber: 'REG-other',
        accreditationNumber: 'ACC-other'
      })
      const [latest] = await seedLedgerEvents(repository, laggingStores, [
        buildPrnCreatedEvent({ ...otherLedger, number: 1 })
      ])

      expect(await repository.findLedgerHead(otherLedger)).toEqual({
        version: 1,
        latest,
        latestSubmission: null
      })
    })

    it('treats null and non-null accreditation numbers as separate ledgers', async () => {
      const registeredOnly = buildLedgerId({
        registrationNumber: 'REG-null-test',
        accreditationNumber: null
      })
      const accredited = buildLedgerId({
        registrationNumber: 'REG-null-test',
        accreditationNumber: 'ACC-non-null'
      })
      const [registeredOnlySubmission] = await seedLedgerEvents(
        repository,
        laggingStores,
        [submission(1, 'log-registered-only', registeredOnly)]
      )
      const [accreditedSubmission, accreditedLatest] = await seedLedgerEvents(
        repository,
        laggingStores,
        [
          submission(1, 'log-accredited', accredited),
          buildPrnCreatedEvent({ ...accredited, number: 2 })
        ]
      )

      expect(await repository.findLedgerHead(registeredOnly)).toEqual({
        version: 1,
        latest: registeredOnlySubmission,
        latestSubmission: registeredOnlySubmission
      })
      expect(await repository.findLedgerHead(accredited)).toEqual({
        version: 2,
        latest: accreditedLatest,
        latestSubmission: accreditedSubmission
      })
    })

    it('does not read a ledger named under a different organisation', async () => {
      await seedLedgerEvents(repository, laggingStores, [
        submission(1, 'log-1')
      ])

      expect(
        await repository.findLedgerHead({
          ...LEDGER,
          organisationNumber: anotherOrganisationNumber()
        })
      ).toBeNull()
    })

    it('round-trips high-precision amounts exactly', async () => {
      await seedLedgerEvents(repository, laggingStores, [
        buildLedgerEvent({
          ...LEDGER,
          number: 1,
          payload: { summaryLogId: 'log-precise', creditTotal: 200.005 },
          openingBalance: { amount: 0, availableAmount: 0 },
          closingBalance: { amount: 200.005, availableAmount: 200.005 }
        })
      ])

      const head = await repository.findLedgerHead(LEDGER)

      expect(head?.latest.closingBalance).toEqual({
        amount: 200.005,
        availableAmount: 200.005
      })
      expect(head?.latestSubmission?.payload).toMatchObject({
        creditTotal: 200.005
      })
    })

    describe('with a minimum version', () => {
      it('waits for the minimum version of a write it has not yet read', async () => {
        const [, latest] = await repository.appendEvents([
          submission(1, 'log-1'),
          buildPrnCreatedEvent({ ...LEDGER, number: 2 })
        ])

        expect(await repository.findLedgerHead(LEDGER, 2)).toEqual({
          version: 2,
          latest,
          latestSubmission: expect.objectContaining({ number: 1 })
        })
      })

      it('throws a consistency timeout when the ledger does not reach the minimum', async () => {
        await repository.appendEvents([submission(1, 'log-1')])

        await expect(
          repository.findLedgerHead(LEDGER, 2)
        ).rejects.toMatchObject({
          isBoom: true,
          code: errorCodes.consistencyTimeout,
          output: { statusCode: 500 }
        })
      })

      it('throws a consistency timeout when the ledger is empty', async () => {
        await expect(
          repository.findLedgerHead(LEDGER, 1)
        ).rejects.toMatchObject({
          isBoom: true,
          code: errorCodes.consistencyTimeout
        })
      })
    })
  })
}
