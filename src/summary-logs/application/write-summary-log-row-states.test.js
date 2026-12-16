import { createLaggingStores } from '#common/helpers/lagging-store.js'
import { describe, it, expect, beforeEach } from 'vitest'

import { writeSummaryLogRowStates } from './write-summary-log-row-states.js'
import {
  createInMemorySummaryLogRowStatesRepository,
  DEFAULT_LEDGER_ID
} from '#waste-records/test-support.js'
import { WASTE_RECORD_TYPE } from '#waste-records/index.js'

/** @typedef {import('#waste-records/index.js').WasteRecord} WasteRecord */
import { WASTE_BALANCE_OUTCOME } from '#waste-balances/domain/waste-balance-classification.js'
import { CLASSIFICATION_REASON } from '#summary-logs/domain/table-schemas/shared/classification-reason.js'
import { toSummaryLogFileId } from '#summary-logs/domain/ids.js'
import { tableSchemasOf } from '#summary-logs/domain/table-schemas/index.js'
import { PROCESSING_TYPES } from '#summary-logs/domain/meta-fields.js'
import { toYear } from '#common/helpers/dates/year.js'

/** @import { LaggingStores } from '#common/helpers/lagging-store.js' */
/** @import {AccreditationValidity} from '#domain/organisations/accreditation.js' */

/**
 * @param {{ rowId: string, tonnage: number }} args
 * @returns {WasteRecord}
 */
const buildRegisteredOnlyRecord = ({ rowId, tonnage }) => ({
  rowId,
  type: WASTE_RECORD_TYPE.RECEIVED,
  data: {
    processingType: 'REPROCESSOR_REGISTERED_ONLY',
    NET_WEIGHT: tonnage
  }
})

/**
 * @param {{ rowId: string, tonnage: number }} args
 * @returns {WasteRecord}
 */
const buildReceivedRecord = ({ rowId, tonnage }) => ({
  rowId,
  type: WASTE_RECORD_TYPE.RECEIVED,
  data: {
    processingType: 'REPROCESSOR_REGISTERED_ONLY',
    TONNAGE_RECEIVED_FOR_RECYCLING: tonnage
  }
})

/**
 * @param {{ rowId: string }} args
 * @returns {WasteRecord}
 */
const buildIncompleteReprocessorInputRecord = ({ rowId }) => ({
  rowId,
  type: WASTE_RECORD_TYPE.RECEIVED,
  data: {
    processingType: 'REPROCESSOR_INPUT',
    ROW_ID: String(rowId),
    DATE_RECEIVED_FOR_REPROCESSING: '2026-02-01',
    EWC_CODE: '15 01 02',
    DESCRIPTION_WASTE: 'Plastic packaging',
    WERE_PRN_OR_PERN_ISSUED_ON_THIS_WASTE: 'No',
    GROSS_WEIGHT: 10,
    TARE_WEIGHT: 1,
    PALLET_WEIGHT: 0,
    NET_WEIGHT: 9,
    BAILING_WIRE_PROTOCOL: 'No',
    HOW_DID_YOU_CALCULATE_RECYCLABLE_PROPORTION: 'Sampling',
    WEIGHT_OF_NON_TARGET_MATERIALS: 0,
    RECYCLABLE_PROPORTION_PERCENTAGE: 100
    // TONNAGE_RECEIVED_FOR_RECYCLING deliberately absent
  }
})

const overseasSites = /** @type {any} */ (new Map())

const registeredOnlyLedgerId = {
  ...DEFAULT_LEDGER_ID,
  accreditationNumber: null
}

const accreditedLedgerId = DEFAULT_LEDGER_ID

/** @type {AccreditationValidity} */
const accreditation = {
  validFrom: '2023-01-01',
  validTo: '2030-12-31',
  timeline: [{ status: 'approved', at: '2022-12-15T00:00:00.000Z' }]
}

describe('writeSummaryLogRowStates', () => {
  /** @type {LaggingStores} */
  let laggingStores
  let summaryLogRowStatesRepository

  beforeEach(() => {
    laggingStores = createLaggingStores()
    summaryLogRowStatesRepository = createInMemorySummaryLogRowStatesRepository(
      undefined,
      laggingStores
    )()
  })

  it('writes a row state per record under the registered-only ledger', async () => {
    await writeSummaryLogRowStates({
      summaryLogRowStatesRepository,
      wasteRecords: [
        buildRegisteredOnlyRecord({ rowId: '1', tonnage: 10 }),
        buildRegisteredOnlyRecord({ rowId: '2', tonnage: 20 })
      ],
      ledgerId: registeredOnlyLedgerId,
      summaryLogId: toSummaryLogFileId('log-A'),
      classificationContext: {
        tableSchemas: tableSchemasOf(
          toYear(2026),
          PROCESSING_TYPES.REPROCESSOR_REGISTERED_ONLY
        ),
        accreditation: null,
        overseasSites
      }
    })
    await laggingStores.settled()

    const committed =
      await summaryLogRowStatesRepository.findWasteRecordStatesForSummaryLog(
        registeredOnlyLedgerId,
        'log-A'
      )
    expect(committed.map((doc) => doc.rowId).sort()).toEqual(['1', '2'])
    expect(committed.find((doc) => doc.rowId === '1')).toMatchObject({
      wasteRecordType: WASTE_RECORD_TYPE.RECEIVED,
      classification: {
        outcome: WASTE_BALANCE_OUTCOME.NOT_APPLICABLE,
        reasons: [],
        transactionAmount: 0
      }
    })
  })

  it('stores tonnages coerced to two decimal places', async () => {
    await writeSummaryLogRowStates({
      summaryLogRowStatesRepository,
      wasteRecords: [buildReceivedRecord({ rowId: '1', tonnage: 1.005 })],
      ledgerId: registeredOnlyLedgerId,
      summaryLogId: toSummaryLogFileId('log-A'),
      classificationContext: {
        tableSchemas: tableSchemasOf(
          toYear(2026),
          PROCESSING_TYPES.REPROCESSOR_REGISTERED_ONLY
        ),
        accreditation: null,
        overseasSites
      }
    })
    await laggingStores.settled()

    const [committed] =
      await summaryLogRowStatesRepository.findWasteRecordStatesForSummaryLog(
        registeredOnlyLedgerId,
        'log-A'
      )
    expect(committed.data.TONNAGE_RECEIVED_FOR_RECYCLING).toBe(1.01)
  })

  it('stores weight quantities coerced to two decimal places', async () => {
    await writeSummaryLogRowStates({
      summaryLogRowStatesRepository,
      wasteRecords: [buildRegisteredOnlyRecord({ rowId: '1', tonnage: 7.536 })],
      ledgerId: registeredOnlyLedgerId,
      summaryLogId: toSummaryLogFileId('log-A'),
      classificationContext: {
        tableSchemas: tableSchemasOf(
          toYear(2026),
          PROCESSING_TYPES.REPROCESSOR_REGISTERED_ONLY
        ),
        accreditation: null,
        overseasSites
      }
    })
    await laggingStores.settled()

    const [committed] =
      await summaryLogRowStatesRepository.findWasteRecordStatesForSummaryLog(
        registeredOnlyLedgerId,
        'log-A'
      )
    expect(committed.data.NET_WEIGHT).toBe(7.54)
  })

  it('stores tonnages so round-each-then-sum no longer drifts from sum-then-round', async () => {
    await writeSummaryLogRowStates({
      summaryLogRowStatesRepository,
      wasteRecords: [
        buildReceivedRecord({ rowId: '1', tonnage: 1.005 }),
        buildReceivedRecord({ rowId: '2', tonnage: 1.005 }),
        buildReceivedRecord({ rowId: '3', tonnage: 1.005 })
      ],
      ledgerId: registeredOnlyLedgerId,
      summaryLogId: toSummaryLogFileId('log-A'),
      classificationContext: {
        tableSchemas: tableSchemasOf(
          toYear(2026),
          PROCESSING_TYPES.REPROCESSOR_REGISTERED_ONLY
        ),
        accreditation: null,
        overseasSites
      }
    })
    await laggingStores.settled()

    const committed =
      await summaryLogRowStatesRepository.findWasteRecordStatesForSummaryLog(
        registeredOnlyLedgerId,
        'log-A'
      )
    const storedTonnages = committed.map(
      (doc) => doc.data.TONNAGE_RECEIVED_FOR_RECYCLING
    )
    // Stored per-row values are already 2dp, so summing them yields the
    // round-each-then-sum total (3.03) however a consumer adds them — the
    // sum-then-round residual (3.015 → 3.02) can no longer arise.
    expect(storedTonnages).toEqual([1.01, 1.01, 1.01])
    expect(storedTonnages.reduce((sum, t) => sum + t, 0)).toBeCloseTo(3.03, 10)
  })

  it('writes the row states under the supplied accreditation ledger', async () => {
    await writeSummaryLogRowStates({
      summaryLogRowStatesRepository,
      wasteRecords: [buildRegisteredOnlyRecord({ rowId: '1', tonnage: 10 })],
      ledgerId: accreditedLedgerId,
      summaryLogId: toSummaryLogFileId('log-A'),
      classificationContext: {
        tableSchemas: tableSchemasOf(
          toYear(2026),
          PROCESSING_TYPES.REPROCESSOR_REGISTERED_ONLY
        ),
        accreditation,
        overseasSites
      }
    })
    await laggingStores.settled()

    expect(
      await summaryLogRowStatesRepository.findWasteRecordStatesForSummaryLog(
        accreditedLedgerId,
        'log-A'
      )
    ).toHaveLength(1)
    expect(
      await summaryLogRowStatesRepository.findWasteRecordStatesForSummaryLog(
        registeredOnlyLedgerId,
        'log-A'
      )
    ).toEqual([])
  })

  it('stamps the missing field on a row excluded for incomplete data', async () => {
    await writeSummaryLogRowStates({
      summaryLogRowStatesRepository,
      wasteRecords: [buildIncompleteReprocessorInputRecord({ rowId: '1' })],
      ledgerId: accreditedLedgerId,
      summaryLogId: toSummaryLogFileId('log-A'),
      classificationContext: {
        tableSchemas: tableSchemasOf(
          toYear(2026),
          PROCESSING_TYPES.REPROCESSOR_INPUT
        ),
        accreditation,
        overseasSites
      }
    })
    await laggingStores.settled()

    const [committed] =
      await summaryLogRowStatesRepository.findWasteRecordStatesForSummaryLog(
        accreditedLedgerId,
        'log-A'
      )

    expect(committed.classification.outcome).toBe(
      WASTE_BALANCE_OUTCOME.EXCLUDED
    )
    expect(committed.classification.reasons).toContainEqual({
      code: CLASSIFICATION_REASON.MISSING_REQUIRED_FIELD,
      field: 'TONNAGE_RECEIVED_FOR_RECYCLING'
    })
  })

  it('is idempotent — re-running the same submission adds no duplicate', async () => {
    const submit = () =>
      writeSummaryLogRowStates({
        summaryLogRowStatesRepository,
        wasteRecords: [buildRegisteredOnlyRecord({ rowId: '1', tonnage: 10 })],
        ledgerId: registeredOnlyLedgerId,
        summaryLogId: toSummaryLogFileId('log-A'),
        classificationContext: {
          tableSchemas: tableSchemasOf(
            toYear(2026),
            PROCESSING_TYPES.REPROCESSOR_REGISTERED_ONLY
          ),
          accreditation: null,
          overseasSites
        }
      })

    await submit()
    await submit()
    await laggingStores.settled()

    const committed =
      await summaryLogRowStatesRepository.findWasteRecordStatesForSummaryLog(
        registeredOnlyLedgerId,
        'log-A'
      )
    expect(committed).toHaveLength(1)
  })
})
