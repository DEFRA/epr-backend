import { describe, beforeEach, expect } from 'vitest'
import {
  toAccreditationNumber,
  toRegistrationNumber
} from '#domain/organisations/numbers.js'
import { toSummaryLogFileId } from '#summary-logs/domain/ids.js'
import { WASTE_RECORD_TYPE } from '#waste-records/domain/model.js'

import {
  buildSummaryLogRowStateEntry,
  DEFAULT_LEDGER_ID,
  anotherOrganisationNumber,
  seedSummaryLogRowStates
} from '../test-data.js'

/** @import { TestAPI } from 'vitest' */
/** @import { LaggingStores } from '#common/helpers/lagging-store.js' */
/** @import { WasteBalanceLedgerId } from '#waste-balances/repository/ledger-schema.js' */
/** @import { RowData, SummaryLogRowStatesRepository } from '../port.js' */

const OTHER_ORGANISATION = {
  ...DEFAULT_LEDGER_ID,
  organisationNumber: anotherOrganisationNumber()
}
const OTHER_REGISTRATION = {
  ...DEFAULT_LEDGER_ID,
  registrationNumber: toRegistrationNumber('REG-2')
}
const OTHER_ACCREDITATION = {
  ...DEFAULT_LEDGER_ID,
  accreditationNumber: toAccreditationNumber('ACC-2')
}
const REGISTERED_ONLY = { ...DEFAULT_LEDGER_ID, accreditationNumber: null }

const RECEIVED_TONNAGE = Object.freeze({
  wasteRecordType: WASTE_RECORD_TYPE.RECEIVED,
  dataFields: ['tonnage']
})

/** @param {AsyncIterable<RowData>} rows */
const collect = async (rows) => {
  /** @type {RowData[]} */
  const collected = []
  for await (const row of rows) {
    collected.push(row)
  }
  return collected.sort((a, b) => a.rowId.localeCompare(b.rowId))
}

/** @param {TestAPI} it */
export const testStreamRowDataInSummaryLogBehaviour = (it) => {
  describe('streamRowDataInSummaryLog', () => {
    /** @type {SummaryLogRowStatesRepository} */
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
     * @param {WasteBalanceLedgerId} ledgerId
     * @param {string} summaryLogId
     * @param {Parameters<SummaryLogRowStatesRepository['streamRowDataInSummaryLog']>[2]} [rows]
     */
    const read = (ledgerId, summaryLogId, rows = RECEIVED_TONNAGE) =>
      repository.streamRowDataInSummaryLog(
        ledgerId,
        toSummaryLogFileId(summaryLogId),
        rows
      )

    it('yields nothing for a summary log with no row states', async () => {
      expect(await collect(read(DEFAULT_LEDGER_ID, 'unknown-log'))).toEqual([])
    })

    it('yields each row ID with its data cut to the fields asked for, leaving a field the row lacks absent', async () => {
      await seedSummaryLogRowStates(
        repository,
        laggingStores,
        DEFAULT_LEDGER_ID,
        [
          buildSummaryLogRowStateEntry({
            rowId: 'row-1',
            data: { supplierName: 'Acme', tonnage: 10, osrId: 100 }
          })
        ],
        'log-1'
      )

      expect(
        await collect(
          read(DEFAULT_LEDGER_ID, 'log-1', {
            wasteRecordType: WASTE_RECORD_TYPE.RECEIVED,
            dataFields: ['tonnage', 'osrId', 'dateReceived']
          })
        )
      ).toStrictEqual([{ rowId: 'row-1', data: { tonnage: 10, osrId: 100 } }])
    })

    it('yields empty data for a row holding none of the fields asked for', async () => {
      await seedSummaryLogRowStates(
        repository,
        laggingStores,
        DEFAULT_LEDGER_ID,
        [
          buildSummaryLogRowStateEntry({
            rowId: 'row-1',
            data: { tonnage: 10 }
          })
        ],
        'log-1'
      )

      expect(
        await collect(
          read(DEFAULT_LEDGER_ID, 'log-1', {
            wasteRecordType: WASTE_RECORD_TYPE.RECEIVED,
            dataFields: ['dateReceived']
          })
        )
      ).toStrictEqual([{ rowId: 'row-1', data: {} }])
    })

    it('yields only the rows of the waste record type asked for', async () => {
      await seedSummaryLogRowStates(
        repository,
        laggingStores,
        DEFAULT_LEDGER_ID,
        [
          buildSummaryLogRowStateEntry({
            rowId: 'row-1',
            wasteRecordType: WASTE_RECORD_TYPE.RECEIVED
          }),
          buildSummaryLogRowStateEntry({
            rowId: 'row-2',
            wasteRecordType: WASTE_RECORD_TYPE.EXPORTED
          })
        ],
        'log-1'
      )

      const rows = await collect(read(DEFAULT_LEDGER_ID, 'log-1'))

      expect(rows.map((row) => row.rowId)).toEqual(['row-1'])
    })

    it('yields only the rows the summary log holds', async () => {
      await seedSummaryLogRowStates(
        repository,
        laggingStores,
        DEFAULT_LEDGER_ID,
        [
          buildSummaryLogRowStateEntry({ rowId: 'row-1' }),
          buildSummaryLogRowStateEntry({ rowId: 'row-2' })
        ],
        'log-1'
      )
      await seedSummaryLogRowStates(
        repository,
        laggingStores,
        DEFAULT_LEDGER_ID,
        [
          buildSummaryLogRowStateEntry({
            rowId: 'row-1',
            data: { tonnage: 99 }
          })
        ],
        'log-2'
      )

      expect(await collect(read(DEFAULT_LEDGER_ID, 'log-2'))).toEqual([
        { rowId: 'row-1', data: { tonnage: 99 } }
      ])
    })

    it('stops cleanly when the reader stops early, and reads in full again afterwards', async () => {
      await seedSummaryLogRowStates(
        repository,
        laggingStores,
        DEFAULT_LEDGER_ID,
        [
          buildSummaryLogRowStateEntry({ rowId: 'row-1' }),
          buildSummaryLogRowStateEntry({ rowId: 'row-2' }),
          buildSummaryLogRowStateEntry({ rowId: 'row-3' })
        ],
        'log-1'
      )

      const rows = read(DEFAULT_LEDGER_ID, 'log-1')[Symbol.asyncIterator]()
      const first = await rows.next()
      const stopped = await rows.return?.()

      expect(first.done).toBe(false)
      expect(stopped?.done).toBe(true)
      expect(await collect(read(DEFAULT_LEDGER_ID, 'log-1'))).toHaveLength(3)
    })

    describe.each([
      ['organisation', OTHER_ORGANISATION],
      ['registration', OTHER_REGISTRATION],
      ['accreditation', OTHER_ACCREDITATION],
      ['registered-only phase', REGISTERED_ONLY]
    ])('the same summary log under a different %s', (_, otherLedgerId) => {
      beforeEach(async () => {
        await seedSummaryLogRowStates(
          repository,
          laggingStores,
          DEFAULT_LEDGER_ID,
          [buildSummaryLogRowStateEntry({ data: { tonnage: 10 } })],
          'log-1'
        )
        await seedSummaryLogRowStates(
          repository,
          laggingStores,
          otherLedgerId,
          [buildSummaryLogRowStateEntry({ data: { tonnage: 20 } })],
          'log-1'
        )
      })

      it('yields only the rows of the ledger asked for', async () => {
        expect(await collect(read(DEFAULT_LEDGER_ID, 'log-1'))).toEqual([
          { rowId: 'row-1', data: { tonnage: 10 } }
        ])
      })

      it('yields only the rows of the other ledger when it is the one asked for', async () => {
        expect(await collect(read(otherLedgerId, 'log-1'))).toEqual([
          { rowId: 'row-1', data: { tonnage: 20 } }
        ])
      })
    })
  })
}
