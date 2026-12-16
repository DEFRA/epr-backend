import { describe, beforeEach, expect } from 'vitest'

import {
  buildSummaryLogRowStateEntry,
  DEFAULT_LEDGER_ID,
  anotherOrganisationNumber,
  seedSummaryLogRowStates
} from '../test-data.js'
import {
  toAccreditationNumber,
  toRegistrationNumber
} from '#domain/organisations/numbers.js'
import { toSummaryLogFileId } from '#summary-logs/domain/ids.js'

/** @import { LaggingStores } from '#common/helpers/lagging-store.js' */

const REGISTERED_ONLY = { ...DEFAULT_LEDGER_ID, accreditationNumber: null }
const OTHER_ACCREDITATION = {
  ...DEFAULT_LEDGER_ID,
  accreditationNumber: toAccreditationNumber('ACC-2')
}
const OTHER_ORGANISATION = {
  ...DEFAULT_LEDGER_ID,
  organisationNumber: anotherOrganisationNumber()
}
const OTHER_REGISTRATION = {
  ...DEFAULT_LEDGER_ID,
  registrationNumber: toRegistrationNumber('REG-2')
}

export const testFindRowStatesForSummaryLogFileBehaviour = (it) => {
  describe('findRowStatesForSummaryLogFile', () => {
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

    /**
     * @param {string} fileId
     * @param {import('#waste-balances/repository/ledger-schema.js').WasteBalanceLedgerId} [ledgerId]
     */
    const find = (fileId, ledgerId = DEFAULT_LEDGER_ID) =>
      repository.findRowStatesForSummaryLogFile(
        ledgerId.organisationNumber,
        ledgerId.registrationNumber,
        toSummaryLogFileId(fileId)
      )

    it('returns an empty list for a file id nothing was submitted under', async () => {
      expect(await find('unknown-file')).toEqual([])
    })

    it('returns every row state of the submission', async () => {
      await seedSummaryLogRowStates(
        repository,
        laggingStores,
        DEFAULT_LEDGER_ID,
        [
          buildSummaryLogRowStateEntry({ rowId: 'row-1' }),
          buildSummaryLogRowStateEntry({ rowId: 'row-2' }),
          buildSummaryLogRowStateEntry({ rowId: 'row-3' })
        ],
        'file-1'
      )

      const rowStates = await find('file-1')

      expect(rowStates.map((state) => state.rowId).sort()).toEqual([
        'row-1',
        'row-2',
        'row-3'
      ])
    })

    it('returns the full row state, carrying the partition that wrote it', async () => {
      await seedSummaryLogRowStates(
        repository,
        laggingStores,
        REGISTERED_ONLY,
        [buildSummaryLogRowStateEntry({ rowId: 'row-1' })],
        'file-1'
      )

      const [rowState] = await find('file-1')

      expect(rowState).toMatchObject({
        accreditationNumber: null,
        rowId: 'row-1',
        classification: {
          outcome: 'INCLUDED',
          reasons: [],
          transactionAmount: 10
        }
      })
    })

    it('returns the rows of whichever partition wrote them without being told which', async () => {
      await seedSummaryLogRowStates(
        repository,
        laggingStores,
        OTHER_ACCREDITATION,
        [buildSummaryLogRowStateEntry({ rowId: 'row-1' })],
        'file-1'
      )

      const rowStates = await find('file-1')

      expect(rowStates).toHaveLength(1)
      expect(rowStates[0].accreditationNumber).toBe(
        OTHER_ACCREDITATION.accreditationNumber
      )
    })

    it('returns an empty list for that file id under a different registration', async () => {
      await seedSummaryLogRowStates(
        repository,
        laggingStores,
        DEFAULT_LEDGER_ID,
        [buildSummaryLogRowStateEntry({ rowId: 'row-1' })],
        'file-1'
      )

      expect(await find('file-1', OTHER_REGISTRATION)).toEqual([])
    })

    it('returns an empty list for that file id under a different organisation', async () => {
      await seedSummaryLogRowStates(
        repository,
        laggingStores,
        DEFAULT_LEDGER_ID,
        [buildSummaryLogRowStateEntry({ rowId: 'row-1' })],
        'file-1'
      )

      expect(await find('file-1', OTHER_ORGANISATION)).toEqual([])
    })

    it('returns the rows of an earlier submission, not only the latest', async () => {
      await seedSummaryLogRowStates(
        repository,
        laggingStores,
        DEFAULT_LEDGER_ID,
        [
          buildSummaryLogRowStateEntry({ rowId: 'row-1', data: { tonnage: 1 } })
        ],
        'file-old'
      )
      await seedSummaryLogRowStates(
        repository,
        laggingStores,
        DEFAULT_LEDGER_ID,
        [
          buildSummaryLogRowStateEntry({ rowId: 'row-1', data: { tonnage: 2 } })
        ],
        'file-new'
      )

      const rowStates = await find('file-old')

      expect(rowStates).toHaveLength(1)
      expect(rowStates[0].data).toEqual({ tonnage: 1 })
    })

    it('returns a copy that a later write to the same row does not change', async () => {
      const entry = buildSummaryLogRowStateEntry({ rowId: 'row-1' })
      await seedSummaryLogRowStates(
        repository,
        laggingStores,
        DEFAULT_LEDGER_ID,
        [entry],
        'file-1'
      )

      const [rowState] = await find('file-1')
      await seedSummaryLogRowStates(
        repository,
        laggingStores,
        DEFAULT_LEDGER_ID,
        [entry],
        'file-2'
      )

      expect(rowState.summaryLogIds).toEqual(['file-1'])
    })

    it('returns a copy, so changing it does not change what is stored', async () => {
      await seedSummaryLogRowStates(
        repository,
        laggingStores,
        DEFAULT_LEDGER_ID,
        [buildSummaryLogRowStateEntry({ rowId: 'row-1' })],
        'file-1'
      )

      const [rowState] = await find('file-1')
      rowState.data.tonnage = 999
      rowState.summaryLogIds.push(toSummaryLogFileId('file-injected'))

      const [stored] = await find('file-1')
      expect(stored.data.tonnage).toBe(10)
      expect(stored.summaryLogIds).toEqual(['file-1'])
    })
  })
}
