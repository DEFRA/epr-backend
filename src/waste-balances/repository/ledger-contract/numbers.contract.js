/** @import { LedgerContractContext } from '../ledger-test-helpers.js' */
import { describe, beforeEach, expect } from 'vitest'

import {
  buildLedgerEvent,
  buildLedgerId,
  seedLedgerEvents
} from '../ledger-test-helpers.js'

const NUMBERS = Object.freeze({
  organisationNumber: '500001',
  registrationNumber: 'REG-1',
  accreditationNumber: 'ACC-1',
  year: 2026
})

const LEDGER_ID = Object.freeze(buildLedgerId())

const REGISTERED_ONLY_LEDGER_ID = Object.freeze(
  buildLedgerId({ accreditationNumber: null })
)

export const testNumbersBehaviour = (it) => {
  describe('numbers', () => {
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

    it('stores the numbers it is given', async () => {
      const [event] = await seedLedgerEvents(repository, laggingStores, [
        buildLedgerEvent(NUMBERS)
      ])

      expect(event).toMatchObject(NUMBERS)
      expect(
        (await repository.findLedgerHead(NUMBERS)).value?.latest
      ).toMatchObject(NUMBERS)
    })

    it('does not store the ids of the ledger', async () => {
      const [event] = await repository.appendEvents([
        {
          ...buildLedgerEvent(NUMBERS),
          organisationId: 'org-1',
          registrationId: 'reg-1',
          accreditationId: 'acc-1'
        }
      ])
      await laggingStores.settled()
      const stored = (await repository.findLedgerHead(NUMBERS)).value?.latest

      for (const written of [event, stored]) {
        expect(written).not.toHaveProperty('organisationId')
        expect(written).not.toHaveProperty('registrationId')
        expect(written).not.toHaveProperty('accreditationId')
      }
    })

    it('stores a null accreditation number for a registered-only ledger', async () => {
      await seedLedgerEvents(repository, laggingStores, [
        buildLedgerEvent({ ...REGISTERED_ONLY_LEDGER_ID })
      ])

      expect(
        ((await repository.findLedgerHead(REGISTERED_ONLY_LEDGER_ID)).value
          ?.latest).accreditationNumber
      ).toBeNull()
    })

    it('refuses an event without its organisation and registration numbers, storing nothing', async () => {
      const {
        organisationNumber: _organisationNumber,
        registrationNumber: _registrationNumber,
        ...withoutNumbers
      } = buildLedgerEvent()

      await expect(repository.appendEvents([withoutNumbers])).rejects.toThrow(
        'Invalid ledger event data: "organisationNumber" is required; "registrationNumber" is required'
      )
      expect((await repository.findLedgerHead(LEDGER_ID)).value).toBeNull()
    })

    it('refuses an accredited event without its accreditation number', async () => {
      const { accreditationNumber: _accreditationNumber, ...withoutNumber } =
        buildLedgerEvent()

      await expect(repository.appendEvents([withoutNumber])).rejects.toThrow(
        'Invalid ledger event data: "accreditationNumber" is required'
      )
    })

    it('refuses a registered-only event without its null accreditation number', async () => {
      const { accreditationNumber: _accreditationNumber, ...withoutNumber } =
        buildLedgerEvent({ ...REGISTERED_ONLY_LEDGER_ID })

      await expect(repository.appendEvents([withoutNumber])).rejects.toThrow(
        'Invalid ledger event data: "accreditationNumber" is required'
      )
    })
  })
}
