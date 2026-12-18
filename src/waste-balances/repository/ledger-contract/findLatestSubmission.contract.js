/** @import { LedgerContractContext } from '../ledger-test-helpers.js' */
import { describe, beforeEach, expect } from 'vitest'

import { anotherOrganisationNumber } from '#waste-records/test-support.js'

import {
  buildLedgerId,
  buildPrnCreatedEvent,
  buildSubmissionEvent,
  seedLedgerEvents
} from '../ledger-test-helpers.js'

const LEDGER = buildLedgerId({
  registrationNumber: 'REG-latest-submission',
  accreditationNumber: 'ACC-latest-submission'
})

export const testFindLatestSubmissionBehaviour = (it) => {
  describe('findLatestSubmission', () => {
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

    it('returns nothing at version 0 when the ledger is empty', async () => {
      expect(await repository.findLatestSubmission(LEDGER)).toEqual({
        version: 0,
        value: null
      })
    })

    it('returns null when the ledger has no submission', async () => {
      await seedLedgerEvents(repository, laggingStores, [
        buildPrnCreatedEvent({ ...LEDGER, number: 1 })
      ])

      expect(await repository.findLatestSubmission(LEDGER)).toEqual({
        version: 1,
        value: null
      })
    })

    it("returns the latest submission at the ledger's version when other kinds of event come after it", async () => {
      const [, latestSubmission] = await seedLedgerEvents(
        repository,
        laggingStores,
        [
          buildSubmissionEvent('log-1', { ...LEDGER, number: 1 }),
          buildSubmissionEvent('log-2', { ...LEDGER, number: 2 }),
          buildPrnCreatedEvent({ ...LEDGER, number: 3 }),
          buildPrnCreatedEvent({ ...LEDGER, number: 4 })
        ]
      )

      expect(await repository.findLatestSubmission(LEDGER)).toEqual({
        version: 4,
        value: latestSubmission
      })
    })

    it('returns the latest submission when other kinds of event come between submissions', async () => {
      const [, , latestSubmission] = await seedLedgerEvents(
        repository,
        laggingStores,
        [
          buildSubmissionEvent('log-1', { ...LEDGER, number: 1 }),
          buildPrnCreatedEvent({ ...LEDGER, number: 2 }),
          buildSubmissionEvent('log-3', { ...LEDGER, number: 3 })
        ]
      )

      expect((await repository.findLatestSubmission(LEDGER)).value).toEqual(
        latestSubmission
      )
    })

    it('treats null and non-null accreditation numbers as separate ledgers', async () => {
      const registeredOnly = buildLedgerId({
        registrationNumber: 'REG-latest-submission-null',
        accreditationNumber: null
      })
      const accredited = buildLedgerId({
        registrationNumber: 'REG-latest-submission-null',
        accreditationNumber: 'ACC-latest-submission-non-null'
      })
      const [registeredOnlySubmission] = await seedLedgerEvents(
        repository,
        laggingStores,
        [buildSubmissionEvent('log-registered-only', { ...registeredOnly })]
      )
      const [accreditedSubmission] = await seedLedgerEvents(
        repository,
        laggingStores,
        [buildSubmissionEvent('log-accredited', { ...accredited })]
      )

      expect(
        (await repository.findLatestSubmission(registeredOnly)).value
      ).toEqual(registeredOnlySubmission)
      expect((await repository.findLatestSubmission(accredited)).value).toEqual(
        accreditedSubmission
      )
    })

    it('does not read a ledger named under a different organisation', async () => {
      await seedLedgerEvents(repository, laggingStores, [
        buildSubmissionEvent('log-1', { ...LEDGER, number: 1 })
      ])

      expect(
        await repository.findLatestSubmission({
          ...LEDGER,
          organisationNumber: anotherOrganisationNumber()
        })
      ).toEqual({ version: 0, value: null })
    })
  })
}
