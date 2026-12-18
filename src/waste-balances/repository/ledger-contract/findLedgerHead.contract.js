/** @import { LedgerContractContext } from '../ledger-test-helpers.js' */
import { describe, beforeEach, expect } from 'vitest'

import { anotherOrganisationNumber } from '#waste-records/test-support.js'

import {
  buildLedgerEvent,
  buildLedgerId,
  buildPrnCreatedEvent,
  buildSubmissionEvent,
  seedLedgerEvents
} from '../ledger-test-helpers.js'

const LEDGER = buildLedgerId({
  registrationNumber: 'REG-head',
  accreditationNumber: 'ACC-head'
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

    it('returns no head at version 0 when the ledger is empty', async () => {
      expect(await repository.findLedgerHead(LEDGER)).toEqual({
        version: 0,
        value: null
      })
    })

    it("returns the latest event and the latest submission before it, at the latest event's number", async () => {
      const [, latestSubmission, , latest] = await seedLedgerEvents(
        repository,
        laggingStores,
        [
          buildSubmissionEvent('log-1', { ...LEDGER, number: 1 }),
          buildSubmissionEvent('log-2', { ...LEDGER, number: 2 }),
          buildPrnCreatedEvent({ ...LEDGER, number: 3 }),
          buildPrnCreatedEvent({ ...LEDGER, number: 4 })
        ]
      )

      expect(await repository.findLedgerHead(LEDGER)).toEqual({
        version: 4,
        value: {
          latest,
          latestSubmission
        }
      })
    })

    it('returns the latest submission when other kinds of event come between submissions', async () => {
      const [, , latestSubmission, latest] = await seedLedgerEvents(
        repository,
        laggingStores,
        [
          buildSubmissionEvent('log-1', { ...LEDGER, number: 1 }),
          buildPrnCreatedEvent({ ...LEDGER, number: 2 }),
          buildSubmissionEvent('log-3', { ...LEDGER, number: 3 }),
          buildPrnCreatedEvent({ ...LEDGER, number: 4 })
        ]
      )

      expect(await repository.findLedgerHead(LEDGER)).toEqual({
        version: 4,
        value: {
          latest,
          latestSubmission
        }
      })
    })

    it('returns one event as both when the latest event is a submission', async () => {
      const [, latest] = await seedLedgerEvents(repository, laggingStores, [
        buildSubmissionEvent('log-1', { ...LEDGER, number: 1 }),
        buildSubmissionEvent('log-2', { ...LEDGER, number: 2 })
      ])

      expect(await repository.findLedgerHead(LEDGER)).toEqual({
        version: 2,
        value: {
          latest,
          latestSubmission: latest
        }
      })
    })

    it('returns no submission when the ledger has none', async () => {
      const [latest] = await seedLedgerEvents(repository, laggingStores, [
        buildPrnCreatedEvent({ ...LEDGER, number: 1 })
      ])

      expect(await repository.findLedgerHead(LEDGER)).toEqual({
        version: 1,
        value: {
          latest,
          latestSubmission: null
        }
      })
    })

    it('reads no event from another ledger', async () => {
      await seedLedgerEvents(repository, laggingStores, [
        buildSubmissionEvent('log-1', { ...LEDGER, number: 1 }),
        buildSubmissionEvent('log-2', { ...LEDGER, number: 2 })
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
        value: {
          latest,
          latestSubmission: null
        }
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
        [
          buildSubmissionEvent('log-registered-only', {
            ...registeredOnly,
            number: 1
          })
        ]
      )
      const [accreditedSubmission, accreditedLatest] = await seedLedgerEvents(
        repository,
        laggingStores,
        [
          buildSubmissionEvent('log-accredited', { ...accredited, number: 1 }),
          buildPrnCreatedEvent({ ...accredited, number: 2 })
        ]
      )

      expect(await repository.findLedgerHead(registeredOnly)).toEqual({
        version: 1,
        value: {
          latest: registeredOnlySubmission,
          latestSubmission: registeredOnlySubmission
        }
      })
      expect(await repository.findLedgerHead(accredited)).toEqual({
        version: 2,
        value: {
          latest: accreditedLatest,
          latestSubmission: accreditedSubmission
        }
      })
    })

    it('does not read a ledger named under a different organisation', async () => {
      await seedLedgerEvents(repository, laggingStores, [
        buildSubmissionEvent('log-1', { ...LEDGER, number: 1 })
      ])

      expect(
        await repository.findLedgerHead({
          ...LEDGER,
          organisationNumber: anotherOrganisationNumber()
        })
      ).toEqual({ version: 0, value: null })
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

      const { value: head } = await repository.findLedgerHead(LEDGER)

      expect(head?.latest.closingBalance).toEqual({
        amount: 200.005,
        availableAmount: 200.005
      })
      expect(head?.latestSubmission?.payload).toMatchObject({
        creditTotal: 200.005
      })
    })
  })
}
