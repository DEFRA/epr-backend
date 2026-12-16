import { describe, beforeEach, expect } from 'vitest'
import { toRegistrationNumber } from '#domain/organisations/numbers.js'
import { PROCESSING_TYPES } from '#summary-logs/domain/meta-fields.js'
import { WASTE_RECORD_TYPE } from '#waste-records/domain/model.js'

import {
  buildSummaryLogRowStateEntry,
  DEFAULT_LEDGER_ID,
  seedSummaryLogRowStates
} from '../test-data.js'

/** @import { LaggingStores } from '#common/helpers/lagging-store.js' */

const collect = async (rowStates) => {
  const collected = []
  for await (const rowState of rowStates) {
    collected.push(rowState)
  }
  return collected
}

export const testStreamRowStatesForSummaryLogsBehaviour = (it) => {
  describe('streamRowStatesForSummaryLogs', () => {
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

    it('yields nothing for summary logs with no row states', async () => {
      expect(
        await collect(repository.streamRowStatesForSummaryLogs(['unknown-log']))
      ).toEqual([])
    })

    it('yields nothing when asked for no summary logs at all', async () => {
      await seedSummaryLogRowStates(
        repository,
        laggingStores,
        DEFAULT_LEDGER_ID,
        [buildSummaryLogRowStateEntry()],
        'log-1'
      )

      expect(
        await collect(repository.streamRowStatesForSummaryLogs([]))
      ).toEqual([])
    })

    it('yields the ledger identity and the row as submitted, and nothing else', async () => {
      await seedSummaryLogRowStates(
        repository,
        laggingStores,
        DEFAULT_LEDGER_ID,
        [
          buildSummaryLogRowStateEntry({
            wasteRecordType: WASTE_RECORD_TYPE.SENT_ON,
            processingType: PROCESSING_TYPES.REPROCESSOR_INPUT,
            data: { tonnage: 7 }
          })
        ],
        'log-1'
      )

      const {
        organisationNumber,
        registrationNumber,
        accreditationNumber,
        year
      } = DEFAULT_LEDGER_ID
      expect(
        await collect(repository.streamRowStatesForSummaryLogs(['log-1']))
      ).toEqual([
        {
          organisationNumber,
          registrationNumber,
          accreditationNumber,
          year,
          wasteRecordType: WASTE_RECORD_TYPE.SENT_ON,
          processingType: PROCESSING_TYPES.REPROCESSOR_INPUT,
          data: { tonnage: 7 }
        }
      ])
    })

    it('yields the union across every summary log asked for', async () => {
      await seedSummaryLogRowStates(
        repository,
        laggingStores,
        DEFAULT_LEDGER_ID,
        [buildSummaryLogRowStateEntry({ rowId: 'row-1' })],
        'log-1'
      )
      await seedSummaryLogRowStates(
        repository,
        laggingStores,
        {
          ...DEFAULT_LEDGER_ID,
          registrationNumber: toRegistrationNumber('REG-2')
        },
        [buildSummaryLogRowStateEntry({ rowId: 'row-2' })],
        'log-2'
      )
      await seedSummaryLogRowStates(
        repository,
        laggingStores,
        {
          ...DEFAULT_LEDGER_ID,
          registrationNumber: toRegistrationNumber('REG-3')
        },
        [buildSummaryLogRowStateEntry({ rowId: 'row-3' })],
        'log-3'
      )

      const yielded = await collect(
        repository.streamRowStatesForSummaryLogs(['log-1', 'log-3'])
      )

      expect(
        yielded.map((rowState) => rowState.registrationNumber).sort()
      ).toEqual(['REG-1', 'REG-3'])
    })

    it('yields a row state only once however many of the asked-for logs share it', async () => {
      const entry = buildSummaryLogRowStateEntry()

      await seedSummaryLogRowStates(
        repository,
        laggingStores,
        DEFAULT_LEDGER_ID,
        [entry],
        'log-1'
      )
      await seedSummaryLogRowStates(
        repository,
        laggingStores,
        DEFAULT_LEDGER_ID,
        [entry],
        'log-2'
      )

      const yielded = await collect(
        repository.streamRowStatesForSummaryLogs(['log-1', 'log-2'])
      )

      expect(yielded).toHaveLength(1)
    })

    it('yields each submission separately when the row changed between them', async () => {
      await seedSummaryLogRowStates(
        repository,
        laggingStores,
        DEFAULT_LEDGER_ID,
        [
          buildSummaryLogRowStateEntry({ rowId: 'row-1', data: { tonnage: 1 } })
        ],
        'log-1'
      )
      await seedSummaryLogRowStates(
        repository,
        laggingStores,
        DEFAULT_LEDGER_ID,
        [
          buildSummaryLogRowStateEntry({ rowId: 'row-1', data: { tonnage: 2 } })
        ],
        'log-2'
      )

      const yielded = await collect(
        repository.streamRowStatesForSummaryLogs(['log-1', 'log-2'])
      )

      expect(yielded.map((rowState) => rowState.data.tonnage).sort()).toEqual([
        1, 2
      ])
    })
  })
}
