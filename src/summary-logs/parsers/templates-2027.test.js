import { readFile } from 'node:fs/promises'

import { toYear } from '#common/helpers/dates/year.js'
import { PROCESSING_TYPES } from '#summary-logs/domain/meta-fields.js'
import {
  unfilledValuesForYear,
  tableSchemasOf
} from '#summary-logs/domain/table-schemas/index.js'
import { validationOptionsIn } from '#summary-logs/domain/table-schemas/validation-options-test-helpers.js'

import { parse, PARSE_DEFAULTS } from './exceljs-parser.js'
import { templateDropdowns } from './template-dropdowns-test-helpers.js'

/** @import { TemplateDropdown } from './template-dropdowns-test-helpers.js' */
/** @import { TableSchemas } from '#summary-logs/domain/table-schemas/index.js' */
/** @import { SummaryLogValidationOptions } from '#summary-logs/domain/table-schemas/validation-pipeline.js' */

/**
 * Each dropdown value the service would refuse, as "TABLE.FIELD (cells): value".
 * A column with no value rule accepts anything, so it is skipped.
 *
 * @param {TemplateDropdown[]} dropdowns
 * @param {TableSchemas} tableSchemas
 * @param {SummaryLogValidationOptions} options - the summary log the values are validated in
 * @returns {string[]}
 */
const refusedDropdownValues = (dropdowns, tableSchemas, options) =>
  dropdowns.flatMap(({ table, field, cells, values }) => {
    const schema = tableSchemas[table]
    if (!(field in (schema.validationSchema.describe().keys ?? {}))) {
      return []
    }
    const fieldSchema = schema.validationSchema.extract(field)
    const placeholders = schema.unfilledValues[field] ?? []
    return values
      .filter(
        (value) =>
          !placeholders.includes(String(value)) &&
          fieldSchema.validate(value, { context: options }).error
      )
      .map((value) => `${table}.${field} (${cells}): ${String(value)}`)
  })

describe.each([2027.02, 2027.03])('%s summary log templates', (version) => {
  describe.each([
    {
      fixture: 'summary-log-exporter.xlsx',
      processingType: PROCESSING_TYPES.EXPORTER,
      dropdownFields: ['BASEL_EXPORT_CODE', 'DESCRIPTION_WASTE', 'EWC_CODE']
    },
    {
      fixture: 'summary-log-exporter-registered-only.xlsx',
      processingType: PROCESSING_TYPES.EXPORTER_REGISTERED_ONLY,
      dropdownFields: ['BASEL_EXPORT_CODE', 'MONTH_RECEIVED_FOR_EXPORT']
    },
    {
      fixture: 'summary-log-reprocessor-input.xlsx',
      processingType: PROCESSING_TYPES.REPROCESSOR_INPUT,
      dropdownFields: ['DESCRIPTION_WASTE', 'EWC_CODE']
    },
    {
      fixture: 'summary-log-reprocessor-output.xlsx',
      processingType: PROCESSING_TYPES.REPROCESSOR_OUTPUT,
      dropdownFields: ['ADD_PRODUCT_WEIGHT']
    },
    {
      fixture: 'summary-log-reprocessor-registered-only.xlsx',
      processingType: PROCESSING_TYPES.REPROCESSOR_REGISTERED_ONLY,
      dropdownFields: [
        'HOW_DID_YOU_CALCULATE_RECYCLABLE_PROPORTION',
        'MONTH_RECEIVED_FOR_REPROCESSING'
      ]
    }
  ])('$fixture', ({ fixture, processingType, dropdownFields }) => {
    /** @type {Awaited<ReturnType<typeof parse>>} */
    let parsed
    /** @type {TemplateDropdown[]} */
    let dropdowns

    beforeAll(async () => {
      const buffer = await readFile(
        new URL(
          import.meta.resolve(
            `#data/fixtures/spreadsheet/templates/${version}/${fixture}`
          )
        )
      )
      parsed = await parse(buffer, {
        requiredWorksheet: 'Cover',
        ...PARSE_DEFAULTS,
        unfilledValues: unfilledValuesForYear(toYear(2027))
      })
      dropdowns = await templateDropdowns(buffer, parsed)
    }, 50_000)

    it('reads the dropdowns of the columns the service validates', () => {
      expect(dropdowns.map(({ field }) => field)).toEqual(
        expect.arrayContaining(dropdownFields)
      )
    })

    it('offers only values the 2027 template definition accepts', () => {
      expect(
        refusedDropdownValues(
          dropdowns,
          tableSchemasOf(toYear(2027), processingType),
          // On 2027's last day no 2027 date is future and 2026's correction deadlines have passed
          validationOptionsIn(toYear(2027))
        )
      ).toEqual([])
    })

    it('is a template of its version for its processing type', () => {
      expect(parsed.meta.PROCESSING_TYPE.value).toBe(processingType)
      expect(parsed.meta.TEMPLATE_VERSION.value).toBe(version)
    })

    it('has the tables of the 2027 template definition', () => {
      const tableSchemas = tableSchemasOf(toYear(2027), processingType)

      expect(Object.keys(parsed.data).sort()).toEqual(
        Object.keys(tableSchemas).sort()
      )
    })

    it.each(Object.entries(tableSchemasOf(toYear(2027), processingType)))(
      'has the %s headers of the 2027 template definition',
      (tableName, schema) => {
        const headers = parsed.data[tableName].headers.filter(Boolean)
        expect([...headers].sort()).toEqual([...schema.requiredHeaders].sort())
      }
    )
  })
})
