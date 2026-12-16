import { describe, beforeEach, expect } from 'vitest'

import { toYear } from '#common/helpers/dates/year.js'
import {
  toAccreditationNumber,
  toOrganisationNumber,
  toRegistrationNumber
} from '#domain/organisations/numbers.js'

import { buildSummaryLogRowStateEntry, storedRowStates } from '../test-data.js'

/** @import { LaggingStores } from '#common/helpers/lagging-store.js' */
/** @import { WasteBalanceLedgerId } from '#waste-balances/repository/ledger-schema.js' */

const NUMBERS = Object.freeze({
  organisationNumber: toOrganisationNumber('500001'),
  registrationNumber: toRegistrationNumber('REG-1'),
  accreditationNumber: toAccreditationNumber('ACC-1'),
  year: toYear(2026)
})

export const testNumbersBehaviour = (it) => {
  describe('numbers', () => {
    let repository
    /** @type {Pick<LaggingStores, 'settled'>} */
    let laggingStores

    beforeEach(
      (
        /** @type {*} */ {
          summaryLogRowStatesRepository,
          laggingStores: stores
        }
      ) => {
        repository = summaryLogRowStatesRepository()
        laggingStores = stores
      }
    )

    /** @param {WasteBalanceLedgerId} [ledgerId] */
    const storedState = async (ledgerId = NUMBERS) => {
      const [state] = await storedRowStates(
        repository,
        laggingStores,
        ledgerId,
        'log-1'
      )
      return state
    }

    it('stores the numbers it is given', async () => {
      await repository.upsertSummaryLogRowStates(
        NUMBERS,
        [buildSummaryLogRowStateEntry()],
        'log-1'
      )

      const state = await storedState()
      expect(state).toMatchObject(NUMBERS)
    })

    it('does not store the ids of the ledger', async () => {
      await repository.upsertSummaryLogRowStates(
        {
          ...NUMBERS,
          organisationId: 'org-1',
          registrationId: 'reg-1',
          accreditationId: 'acc-1'
        },
        [buildSummaryLogRowStateEntry()],
        'log-1'
      )

      const state = await storedState()
      expect(state).not.toHaveProperty('organisationId')
      expect(state).not.toHaveProperty('registrationId')
      expect(state).not.toHaveProperty('accreditationId')
    })

    it('stores a null accreditation number for a registered-only row', async () => {
      const registeredOnly = { ...NUMBERS, accreditationNumber: null }
      await repository.upsertSummaryLogRowStates(
        registeredOnly,
        [buildSummaryLogRowStateEntry()],
        'log-1'
      )

      const state = await storedState(registeredOnly)
      expect(state.accreditationNumber).toBeNull()
    })

    it('rejects a row state without the organisation and registration numbers', async () => {
      await expect(
        repository.upsertSummaryLogRowStates(
          { accreditationNumber: 'ACC-1' },
          [buildSummaryLogRowStateEntry()],
          'log-1'
        )
      ).rejects.toThrow(
        'Invalid row state data: "organisationNumber" is required; "registrationNumber" is required'
      )
    })

    it('rejects a row state with no accreditation number, not even null', async () => {
      await expect(
        repository.upsertSummaryLogRowStates(
          {
            organisationNumber: NUMBERS.organisationNumber,
            registrationNumber: NUMBERS.registrationNumber
          },
          [buildSummaryLogRowStateEntry()],
          'log-1'
        )
      ).rejects.toThrow(
        'Invalid row state data: "accreditationNumber" is required'
      )
    })
  })
}
