import { describe, expect } from 'vitest'

import { toRegistrationNumber } from '#domain/organisations/numbers.js'
import { PROCESSING_TYPES } from '#domain/summary-logs/meta-fields.js'
import { toSummaryLogFileId } from '#domain/summary-logs/ids.js'
import { WASTE_RECORD_TYPE } from '#waste-records/domain/model.js'

import { buildSummaryLogRowStateEntry, DEFAULT_LEDGER_ID } from './test-data.js'

/** @import { SummaryLogFileId } from '#domain/summary-logs/ids.js' */
/** @import { WasteBalanceLedgerId } from '#waste-balances/repository/ledger-schema.js' */
/** @import { FindRegistrationTonnages, RegistrationTonnage, SummaryLogRowStatesRepository, SummaryLogRowStatesRepositoryFactory, TonnageQuery } from './port.js' */
/** @import { SummaryLogRowStateEntry } from './schema.js' */

/**
 * `tonnageQuery` reads the row states `summaryLogRowStatesRepository` writes.
 *
 * @typedef {{
 *   summaryLogRowStatesRepository: SummaryLogRowStatesRepositoryFactory
 *   tonnageQuery: () => TonnageQuery
 * }} TonnageQueryFixtures
 */

const LOG_1 = toSummaryLogFileId('log-1')
const LOG_2 = toSummaryLogFileId('log-2')

/**
 * @param {Partial<SummaryLogRowStateEntry>} [overrides]
 * @param {Record<string, unknown>} [data]
 */
const exportedRow = (overrides = {}, data = {}) =>
  buildSummaryLogRowStateEntry({
    wasteRecordType: WASTE_RECORD_TYPE.EXPORTED,
    processingType: PROCESSING_TYPES.EXPORTER,
    data: {
      TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED: 10,
      DATE_OF_EXPORT: '2026-03-15',
      ...data
    },
    ...overrides
  })

/**
 * @param {Partial<SummaryLogRowStateEntry>} [overrides]
 * @param {Record<string, unknown>} [data]
 */
const receivedRow = (overrides = {}, data = {}) =>
  buildSummaryLogRowStateEntry({
    wasteRecordType: WASTE_RECORD_TYPE.RECEIVED,
    processingType: PROCESSING_TYPES.REPROCESSOR_INPUT,
    data: {
      TONNAGE_RECEIVED_FOR_RECYCLING: 20,
      DATE_RECEIVED_FOR_REPROCESSING: '2026-04-15',
      ...data
    },
    ...overrides
  })

/**
 * @param {Partial<SummaryLogRowStateEntry>} [overrides]
 * @param {Record<string, unknown>} [data]
 */
const processedRow = (overrides = {}, data = {}) =>
  buildSummaryLogRowStateEntry({
    wasteRecordType: WASTE_RECORD_TYPE.PROCESSED,
    processingType: PROCESSING_TYPES.REPROCESSOR_OUTPUT,
    data: {
      ADD_PRODUCT_WEIGHT: 'Yes',
      PRODUCT_UK_PACKAGING_WEIGHT_PROPORTION: 30,
      DATE_LOAD_LEFT_SITE: '2026-05-15',
      ...data
    },
    ...overrides
  })

/** @type {RegistrationTonnage} */
const march = {
  organisationNumber: DEFAULT_LEDGER_ID.organisationNumber,
  registrationNumber: DEFAULT_LEDGER_ID.registrationNumber,
  year: 2026,
  monthNumber: 3,
  month: 'Mar',
  type: 'Exporter',
  totalTonnage: 10
}

/** @type {[string, SummaryLogRowStateEntry][]} */
const UNCOUNTED_ROWS = [
  [
    'a processed load whose product weight is not to be added',
    processedRow({}, { ADD_PRODUCT_WEIGHT: 'No' })
  ],
  [
    'a sent-on load',
    exportedRow({ wasteRecordType: WASTE_RECORD_TYPE.SENT_ON })
  ],
  [
    'a load of a kind its template does not count',
    receivedRow({ wasteRecordType: WASTE_RECORD_TYPE.PROCESSED })
  ],
  [
    'a load reported under a template with no tonnage to count',
    exportedRow({ processingType: PROCESSING_TYPES.EXPORTER_REGISTERED_ONLY })
  ],
  [
    'a load with no tonnage',
    exportedRow({}, { TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED: null })
  ],
  [
    'a load of zero tonnes',
    exportedRow({}, { TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED: 0 })
  ],
  [
    'a load whose tonnage is text',
    exportedRow({}, { TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED: '10' })
  ],
  ['a load with no date', exportedRow({}, { DATE_OF_EXPORT: null })],
  [
    'a load whose date cannot be read',
    exportedRow({}, { DATE_OF_EXPORT: 'soon' })
  ],
  [
    'a load whose date is only a number',
    exportedRow({}, { DATE_OF_EXPORT: '5' })
  ],
  [
    'a load dated in a month that does not exist',
    exportedRow({}, { DATE_OF_EXPORT: '2026-13-01' })
  ],
  [
    'a load dated on a day that does not exist',
    exportedRow({}, { DATE_OF_EXPORT: '2026-02-30' })
  ],
  [
    'a load whose tonnage is not a number',
    exportedRow({}, { TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED: Number.NaN })
  ]
]

/**
 * What every tonnage query does, whatever it reads from.
 *
 * @param {*} it - a Vitest `it` that provides `TonnageQueryFixtures`, among
 *   any fixtures of its own, which `TestAPI` cannot express
 */
export const testTonnageQueryContract = (it) => {
  describe('findRegistrationTonnages', () => {
    /** @type {SummaryLogRowStatesRepository} */
    let repository
    /** @type {FindRegistrationTonnages} */
    let findRegistrationTonnages

    it.beforeEach(
      (
        /** @type {TonnageQueryFixtures} */ {
          summaryLogRowStatesRepository,
          tonnageQuery
        }
      ) => {
        repository = summaryLogRowStatesRepository()
        findRegistrationTonnages = tonnageQuery().findRegistrationTonnages
      }
    )

    /**
     * @param {SummaryLogRowStateEntry[]} rows
     * @param {SummaryLogFileId} [summaryLogId]
     * @param {WasteBalanceLedgerId} [ledgerId]
     */
    const submit = (rows, summaryLogId = LOG_1, ledgerId = DEFAULT_LEDGER_ID) =>
      repository.upsertSummaryLogRowStates(ledgerId, rows, summaryLogId)

    /** @param {SummaryLogRowStateEntry[]} rows */
    const tonnagesOf = async (rows) => {
      await submit(rows)
      return findRegistrationTonnages([LOG_1])
    }

    it('finds nothing in a summary log with no row states', async () => {
      expect(await findRegistrationTonnages([LOG_1])).toEqual([])
    })

    it('finds nothing when asked for no summary logs', async () => {
      await submit([exportedRow()])

      expect(await findRegistrationTonnages([])).toEqual([])
    })

    it('counts an exported load in the month it was exported', async () => {
      expect(await tonnagesOf([exportedRow()])).toEqual([march])
    })

    it('counts the tonnage the overseas site received for a load that passed through an interim site', async () => {
      const row = exportedRow(
        {},
        {
          DID_WASTE_PASS_THROUGH_AN_INTERIM_SITE: 'Yes',
          TONNAGE_PASSED_INTERIM_SITE_RECEIVED_BY_OSR: 7
        }
      )

      expect(await tonnagesOf([row])).toEqual([{ ...march, totalTonnage: 7 }])
    })

    it('counts a load a reprocessor received in the month it received it', async () => {
      expect(await tonnagesOf([receivedRow()])).toEqual([
        {
          ...march,
          monthNumber: 4,
          month: 'Apr',
          type: 'Reprocessor',
          totalTonnage: 20
        }
      ])
    })

    it('counts the product weight of a processed load in the month it left the site', async () => {
      expect(await tonnagesOf([processedRow()])).toEqual([
        {
          ...march,
          monthNumber: 5,
          month: 'May',
          type: 'Reprocessor',
          totalTonnage: 30
        }
      ])
    })

    it.for(['2026-03-01T00:00:00.000Z', '2026-03-01T00:30:00'])(
      'reads the timestamp %s as UTC',
      async (/** @type {string} */ timestamp) => {
        const row = exportedRow({}, { DATE_OF_EXPORT: timestamp })

        expect(await tonnagesOf([row])).toEqual([march])
      }
    )

    it.for(UNCOUNTED_ROWS)(
      'leaves out %s',
      async (/** @type {[string, SummaryLogRowStateEntry]} */ [, row]) => {
        expect(await tonnagesOf([row])).toEqual([])
      }
    )

    it('adds up the loads of one registration, month and operator type', async () => {
      const rows = [
        exportedRow({ rowId: 'row-1' }),
        exportedRow(
          { rowId: 'row-2' },
          { TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED: 2.5 }
        )
      ]

      expect(await tonnagesOf(rows)).toEqual([{ ...march, totalTonnage: 12.5 }])
    })

    it('adds up fractions of a tonne without drift', async () => {
      const rows = [0.1, 0.2, 0.3].map((tonnage) =>
        exportedRow(
          { rowId: `row-${tonnage}` },
          { TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED: tonnage }
        )
      )

      expect(await tonnagesOf(rows)).toEqual([{ ...march, totalTonnage: 0.6 }])
    })

    it('keeps months, years and operator types apart', async () => {
      const tonnages = await tonnagesOf([
        exportedRow({ rowId: 'row-1' }),
        exportedRow({ rowId: 'row-2' }, { DATE_OF_EXPORT: '2027-03-15' }),
        exportedRow({ rowId: 'row-3' }, { DATE_OF_EXPORT: '2026-02-15' }),
        receivedRow(
          { rowId: 'row-4' },
          { DATE_RECEIVED_FOR_REPROCESSING: '2026-03-15' }
        )
      ])

      expect(tonnages).toHaveLength(4)
      expect(tonnages).toEqual(
        expect.arrayContaining([
          march,
          { ...march, year: 2027 },
          { ...march, monthNumber: 2, month: 'Feb' },
          { ...march, type: 'Reprocessor', totalTonnage: 20 }
        ])
      )
    })

    it('keeps registrations apart', async () => {
      const anotherRegistration = toRegistrationNumber('REG-2')
      await submit([exportedRow()], LOG_1)
      await submit([exportedRow()], LOG_2, {
        ...DEFAULT_LEDGER_ID,
        registrationNumber: anotherRegistration
      })

      const tonnages = await findRegistrationTonnages([LOG_1, LOG_2])

      expect(tonnages).toHaveLength(2)
      expect(tonnages).toEqual(
        expect.arrayContaining([
          march,
          { ...march, registrationNumber: anotherRegistration }
        ])
      )
    })

    it('counts only the loads of the summary logs asked for', async () => {
      await submit([exportedRow({ rowId: 'row-1' })], LOG_1)
      await submit([exportedRow({ rowId: 'row-2' })], LOG_2)

      expect(await findRegistrationTonnages([LOG_2])).toEqual([march])
    })

    it('counts a load once however many of the summary logs asked for hold it', async () => {
      await submit([exportedRow()], LOG_1)
      await submit([exportedRow()], LOG_2)

      expect(await findRegistrationTonnages([LOG_1, LOG_2])).toEqual([march])
    })
  })
}
