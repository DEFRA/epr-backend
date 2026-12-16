import { describe, expect, it } from 'vitest'

import { toYear } from '#common/helpers/dates/year.js'
import { PROCESSING_TYPES } from '#summary-logs/domain/meta-fields.js'

import { tableSchemasOf } from './index.js'
import {
  LOADS_EXPORTED_CHARACTER_LIMITS_2027,
  RECEIVED_LOADS_FOR_EXPORT_CHARACTER_LIMITS_2027,
  RECEIVED_LOADS_FOR_REPROCESSING_CHARACTER_LIMITS_2027,
  REPROCESSED_LOADS_CHARACTER_LIMITS_2027,
  SENT_ON_LOADS_CHARACTER_LIMITS_2027
} from './shared/index.js'

const tableOf = (year, processingType, tableName) =>
  tableSchemasOf(toYear(year), processingType)[tableName]

/** @type {[string, string, string[]][]} */
const NEW_COLUMNS = [
  [
    PROCESSING_TYPES.EXPORTER,
    'RECEIVED_LOADS_FOR_EXPORT',
    ['PREVIOUS_YEAR_ROW_ID', 'EXIT_PORT', 'DWT_EXPORT_ID', 'DWT_SUPPLY_ID']
  ],
  [
    PROCESSING_TYPES.EXPORTER_REGISTERED_ONLY,
    'LOADS_EXPORTED',
    ['PREVIOUS_YEAR_ROW_ID', 'EXIT_PORT', 'DWT_EXPORT_ID']
  ],
  [
    PROCESSING_TYPES.REPROCESSOR_INPUT,
    'RECEIVED_LOADS_FOR_REPROCESSING',
    ['DWT_SUPPLY_ID']
  ],
  [
    PROCESSING_TYPES.REPROCESSOR_OUTPUT,
    'RECEIVED_LOADS_FOR_REPROCESSING',
    ['DWT_SUPPLY_ID']
  ]
]

/**
 * @param {string} processingType
 * @returns {[string, string, string, number][]}
 */
const reprocessorCharacterLimitsOf = (processingType) => [
  [processingType, 'RECEIVED_LOADS_FOR_REPROCESSING', 'YOUR_REFERENCE', 100],
  [processingType, 'RECEIVED_LOADS_FOR_REPROCESSING', 'WEIGHBRIDGE_TICKET', 20],
  [
    processingType,
    'RECEIVED_LOADS_FOR_REPROCESSING',
    'CARRIER_VEHICLE_REGISTRATION_NUMBER',
    12
  ],
  [processingType, 'REPROCESSED_LOADS', 'WEIGHBRIDGE_TICKET_NUMBER', 20],
  [
    processingType,
    'REPROCESSED_LOADS',
    'HAULIER_VEHICLE_REGISTRATION_NUMBER',
    12
  ],
  [processingType, 'SENT_ON_LOADS', 'YOUR_REFERENCE', 100],
  [processingType, 'SENT_ON_LOADS', 'WEIGHBRIDGE_TICKET', 20]
]

/** @type {[string, string, string, number][]} */
const CHARACTER_LIMITS = [
  [PROCESSING_TYPES.EXPORTER, 'RECEIVED_LOADS_FOR_EXPORT', 'CUSTOMS_CODES', 12],
  [
    PROCESSING_TYPES.EXPORTER,
    'RECEIVED_LOADS_FOR_EXPORT',
    'CONTAINER_NUMBER',
    20
  ],
  [
    PROCESSING_TYPES.EXPORTER,
    'RECEIVED_LOADS_FOR_EXPORT',
    'YOUR_REFERENCE',
    100
  ],
  [
    PROCESSING_TYPES.EXPORTER,
    'RECEIVED_LOADS_FOR_EXPORT',
    'WEIGHBRIDGE_TICKET',
    20
  ],
  [
    PROCESSING_TYPES.EXPORTER,
    'RECEIVED_LOADS_FOR_EXPORT',
    'WASTE_TRANSFER_NOTE',
    20
  ],
  [
    PROCESSING_TYPES.EXPORTER,
    'RECEIVED_LOADS_FOR_EXPORT',
    'CARRIER_VEHICLE_REGISTRATION_NUMBER',
    12
  ],
  [
    PROCESSING_TYPES.EXPORTER,
    'RECEIVED_LOADS_FOR_EXPORT',
    'BILL_OF_LANDING_REFERENCE_NUMBER',
    20
  ],
  [
    PROCESSING_TYPES.EXPORTER,
    'RECEIVED_LOADS_FOR_EXPORT',
    'CUSTOMS_DECLARATION_NUMBER',
    18
  ],
  [PROCESSING_TYPES.EXPORTER, 'SENT_ON_LOADS', 'YOUR_REFERENCE', 100],
  [PROCESSING_TYPES.EXPORTER, 'SENT_ON_LOADS', 'WEIGHBRIDGE_TICKET', 20],
  [
    PROCESSING_TYPES.EXPORTER_REGISTERED_ONLY,
    'LOADS_EXPORTED',
    'CUSTOMS_CODES',
    12
  ],
  [
    PROCESSING_TYPES.EXPORTER_REGISTERED_ONLY,
    'LOADS_EXPORTED',
    'CONTAINER_NUMBER',
    20
  ],
  ...reprocessorCharacterLimitsOf(PROCESSING_TYPES.REPROCESSOR_INPUT),
  ...reprocessorCharacterLimitsOf(PROCESSING_TYPES.REPROCESSOR_OUTPUT)
]

const isChangedIn2027 = (processingType, tableName) =>
  [...NEW_COLUMNS, ...CHARACTER_LIMITS].some(
    ([type, changed]) => type === processingType && changed === tableName
  )

const errorOn = (table, column, value, context = {}) =>
  table.validationSchema
    .validate({ [column]: value }, { context })
    .error?.details.find(({ path }) => path[0] === column)

const tablesChangedOnlyByCharacterLimits = [
  ...new Map(
    CHARACTER_LIMITS.filter(
      ([type, tableName]) =>
        !NEW_COLUMNS.some(
          ([newType, newTable]) => newType === type && newTable === tableName
        )
    ).map(([type, tableName]) => [`${type} ${tableName}`, [type, tableName]])
  ).values()
]

describe('2027 additional columns', () => {
  it.each(NEW_COLUMNS)(
    'adds %s %s headers %j to the 2026 table',
    (processingType, tableName, columns) => {
      const table2026 = tableOf(2026, processingType, tableName)
      const table2027 = tableOf(2027, processingType, tableName)

      expect(table2027.requiredHeaders).toEqual([
        ...table2026.requiredHeaders,
        ...columns
      ])
      expect(table2026.requiredHeaders).not.toEqual(
        expect.arrayContaining(columns)
      )
    }
  )

  const unchangedTables = Object.values(PROCESSING_TYPES).flatMap(
    (processingType) =>
      Object.keys(tableSchemasOf(toYear(2026), processingType))
        .filter((tableName) => !isChangedIn2027(processingType, tableName))
        .map((tableName) => [processingType, tableName])
  )

  it.each(Object.values(PROCESSING_TYPES))(
    'has the 2026 %s tables in 2027',
    (processingType) => {
      expect(Object.keys(tableSchemasOf(toYear(2027), processingType))).toEqual(
        Object.keys(tableSchemasOf(toYear(2026), processingType))
      )
    }
  )

  it.each(unchangedTables)(
    'keeps %s %s as it is in 2026',
    (processingType, tableName) => {
      expect(tableOf(2027, processingType, tableName)).toBe(
        tableOf(2026, processingType, tableName)
      )
    }
  )

  describe.each([
    [PROCESSING_TYPES.EXPORTER, 'RECEIVED_LOADS_FOR_EXPORT', 1000],
    [PROCESSING_TYPES.EXPORTER_REGISTERED_ONLY, 'LOADS_EXPORTED', 2000]
  ])('%s %s PREVIOUS_YEAR_ROW_ID', (processingType, tableName, minimum) => {
    const table = tableOf(2027, processingType, tableName)
    const errorFor = (value) =>
      table.validationSchema
        .validate({ PREVIOUS_YEAR_ROW_ID: value })
        .error?.details.find(({ path }) => path[0] === 'PREVIOUS_YEAR_ROW_ID')

    it.each([minimum, minimum + 1234])('accepts %s', (value) => {
      expect(errorFor(value)).toBeUndefined()
    })

    it('accepts an empty cell', () => {
      expect(
        table.validationSchema.validate({}).error?.details ?? []
      ).not.toContainEqual(
        expect.objectContaining({ path: ['PREVIOUS_YEAR_ROW_ID'] })
      )
    })

    it.each([
      [minimum - 1, `must be at least ${minimum}`],
      [minimum + 0.5, 'must be an integer'],
      ['abc', 'must be a number']
    ])('rejects %s', (value, message) => {
      expect(errorFor(value)?.message).toBe(message)
    })
  })

  describe.each(NEW_COLUMNS)(
    '%s %s row transformer',
    (processingType, tableName, columns) => {
      const table = tableOf(2027, processingType, tableName)
      const textColumns = columns.filter((c) => c !== 'PREVIOUS_YEAR_ROW_ID')
      const row = { ROW_ID: 3000 }

      it('stores the placeholder columns as entered', () => {
        const values = Object.fromEntries(
          textColumns.map((column, index) => [column, 12345 + index])
        )

        const { data } = table.rowTransformer({ ...row, ...values })

        expect(data).toMatchObject(values)
      })

      it.each(textColumns)('validates %s as free text', (column) => {
        const { error } = table.validationSchema.validate({
          [column]: 'x'.repeat(101)
        })

        expect(error?.details).toContainEqual(
          expect.objectContaining({ path: [column] })
        )
      })

      it('keeps empty placeholder columns empty', () => {
        const values = Object.fromEntries(
          textColumns.map((column) => [column, null])
        )

        const { data } = table.rowTransformer({ ...row, ...values })

        expect(data).toMatchObject(values)
      })

      it('matches the 2026 transformer for the other columns', () => {
        const table2026 = tableOf(2026, processingType, tableName)
        const rowData = { ...row, PREVIOUS_YEAR_ROW_ID: 1500, NET_WEIGHT: 9.5 }

        expect(table.rowTransformer(rowData)).toEqual(
          table2026.rowTransformer(rowData)
        )
      })
    }
  )
})

describe('2027 character limits', () => {
  it.each(CHARACTER_LIMITS)(
    'accepts %s %s %s of %s characters',
    (processingType, tableName, column, limit) => {
      const table = tableOf(2027, processingType, tableName)

      expect(errorOn(table, column, 'A'.repeat(limit))).toBeUndefined()
    }
  )

  it.each(CHARACTER_LIMITS)(
    'rejects %s %s %s longer than %s characters',
    (processingType, tableName, column, limit) => {
      const table = tableOf(2027, processingType, tableName)

      expect(errorOn(table, column, 'A'.repeat(limit + 1))?.message).toBe(
        `must be at most ${limit} characters`
      )
    }
  )

  it.each(CHARACTER_LIMITS)(
    'keeps 2026 %s %s %s free of the %s character limit',
    (processingType, tableName, column, limit) => {
      const table = tableOf(2026, processingType, tableName)

      expect(errorOn(table, column, 'A'.repeat(limit + 1))).toBeUndefined()
    }
  )

  it.each(CHARACTER_LIMITS)(
    'accepts %s %s %s longer than %s characters when a linked row takes it from the previous year',
    (processingType, tableName, column, limit) => {
      const table = tableOf(2027, processingType, tableName)

      expect(
        errorOn(table, column, 'A'.repeat(limit + 1), {
          filledIn: true,
          suppliedFields: []
        })
      ).toBeUndefined()
    }
  )

  it.each(CHARACTER_LIMITS)(
    'rejects %s %s %s longer than %s characters when a linked row supplies it',
    (processingType, tableName, column, limit) => {
      const table = tableOf(2027, processingType, tableName)

      expect(
        errorOn(table, column, 'A'.repeat(limit + 1), {
          filledIn: true,
          suppliedFields: [column]
        })?.type
      ).toBe('string.max')
    }
  )

  it('rejects a weighbridge ticket entered as a number longer than 20 digits', () => {
    const table = tableOf(
      2027,
      PROCESSING_TYPES.REPROCESSOR_INPUT,
      'RECEIVED_LOADS_FOR_REPROCESSING'
    )

    expect(
      errorOn(table, 'WEIGHBRIDGE_TICKET', 123456789012345680000)?.message
    ).toBe('must be at most 20 characters')
  })

  it('accepts a reference with accented letters, checking only its length', () => {
    const table = tableOf(
      2027,
      PROCESSING_TYPES.REPROCESSOR_OUTPUT,
      'SENT_ON_LOADS'
    )

    expect(errorOn(table, 'YOUR_REFERENCE', 'Réf Müller 1234')).toBeUndefined()
  })

  it.each([
    [PROCESSING_TYPES.EXPORTER, 'RECEIVED_LOADS_FOR_EXPORT'],
    [PROCESSING_TYPES.EXPORTER_REGISTERED_ONLY, 'LOADS_EXPORTED']
  ])(
    'keeps the permitted characters rule on %s %s CONTAINER_NUMBER',
    (processingType, tableName) => {
      const table = tableOf(2027, processingType, tableName)

      expect(errorOn(table, 'CONTAINER_NUMBER', 'MSKU 1234567 ✓')?.type).toBe(
        'string.pattern.base'
      )
    }
  )

  it.each(tablesChangedOnlyByCharacterLimits)(
    'keeps %s %s as it is in 2026 apart from its validation',
    (processingType, tableName) => {
      const { validationSchema: _2027Rules, ...table2027 } = tableOf(
        2027,
        processingType,
        tableName
      )
      const { validationSchema: _2026Rules, ...table2026 } = tableOf(
        2026,
        processingType,
        tableName
      )

      expect(table2027).toEqual(table2026)
    }
  )

  it.each([
    [
      'RECEIVED_LOADS_FOR_REPROCESSING',
      RECEIVED_LOADS_FOR_REPROCESSING_CHARACTER_LIMITS_2027
    ],
    ['REPROCESSED_LOADS', REPROCESSED_LOADS_CHARACTER_LIMITS_2027],
    ['SENT_ON_LOADS', SENT_ON_LOADS_CHARACTER_LIMITS_2027]
  ])(
    'limits only %s columns every 2027 template with the table requires',
    (tableName, characterLimits) => {
      const tables = [
        PROCESSING_TYPES.EXPORTER,
        PROCESSING_TYPES.REPROCESSOR_INPUT,
        PROCESSING_TYPES.REPROCESSOR_OUTPUT
      ]
        .map((processingType) => tableOf(2027, processingType, tableName))
        .filter(Boolean)

      for (const { requiredHeaders } of tables) {
        expect(requiredHeaders).toEqual(
          expect.arrayContaining(Object.keys(characterLimits))
        )
      }
    }
  )

  it.each([
    [
      PROCESSING_TYPES.EXPORTER,
      'RECEIVED_LOADS_FOR_EXPORT',
      RECEIVED_LOADS_FOR_EXPORT_CHARACTER_LIMITS_2027
    ],
    [
      PROCESSING_TYPES.EXPORTER_REGISTERED_ONLY,
      'LOADS_EXPORTED',
      LOADS_EXPORTED_CHARACTER_LIMITS_2027
    ]
  ])(
    'limits only columns the 2027 %s %s table requires',
    (processingType, tableName, characterLimits) => {
      expect(tableOf(2027, processingType, tableName).requiredHeaders).toEqual(
        expect.arrayContaining(Object.keys(characterLimits))
      )
    }
  )

  it('accepts a weighbridge ticket entered as a number', () => {
    const table = tableOf(
      2027,
      PROCESSING_TYPES.REPROCESSOR_INPUT,
      'RECEIVED_LOADS_FOR_REPROCESSING'
    )

    expect(errorOn(table, 'WEIGHBRIDGE_TICKET', 12345678)).toBeUndefined()
  })
})

describe.each([
  [PROCESSING_TYPES.EXPORTER, 'RECEIVED_LOADS_FOR_EXPORT'],
  [PROCESSING_TYPES.REPROCESSOR_INPUT, 'RECEIVED_LOADS_FOR_REPROCESSING']
])('%s %s DESCRIPTION_WASTE', (processingType, tableName) => {
  const LDPE_DESCRIPTIONS = ['Plastic - LDPE bottles', 'Plastic - LDPE other']

  it.each(LDPE_DESCRIPTIONS)('accepts %s in 2027', (description) => {
    const table = tableOf(2027, processingType, tableName)

    expect(errorOn(table, 'DESCRIPTION_WASTE', description)).toBeUndefined()
  })

  it.each(LDPE_DESCRIPTIONS)('rejects %s in 2026', (description) => {
    const table = tableOf(2026, processingType, tableName)

    expect(errorOn(table, 'DESCRIPTION_WASTE', description)).toBeDefined()
  })

  it('accepts a 2026 description in 2027', () => {
    const table = tableOf(2027, processingType, tableName)

    expect(
      errorOn(table, 'DESCRIPTION_WASTE', 'Plastic - LDPE film clear')
    ).toBeUndefined()
  })
})
