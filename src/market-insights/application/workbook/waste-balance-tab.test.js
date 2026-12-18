import { createOrganisationBuilders } from '#repositories/organisations/contract/test-data.js'
import { assert } from 'vitest'
import {
  WASTE_BALANCE_ROWS,
  WASTE_BALANCE_MATERIALS,
  WORKSHEET_NAME
} from '#market-insights/domain/published-workbook-text.js'
import { toYearMonth } from '#common/helpers/dates/year-month.js'
import {
  GLASS_RECYCLING_PROCESS,
  MATERIAL,
  REGULATOR
} from '#domain/organisations/model.js'
import { PROCESSING_TYPES } from '#summary-logs/domain/meta-fields.js'
import { WASTE_RECORD_TYPE } from '#waste-records/index.js'
import { seedSummaryLogRowStates } from '#waste-records/test-support.js'
import { WASTE_BALANCE_OUTCOME } from '#waste-balances/domain/waste-balance-classification.js'
import { buildLedgerEvent } from '#waste-balances/test-support.js'
import { createAccreditedOperatorInserter } from '#market-insights/accredited-operator-test-helpers.js'
import { buildWasteBalanceTable } from '#market-insights/application/waste-balance-table.js'
import { readMarketInsightsFigures } from '#market-insights/application/read-figures.js'
import { assertPresent, partialMock } from '#test/type-helpers.js'
import { frameOf } from './cells.js'
import { addWasteBalance } from './waste-balance-tab.js'
import {
  itMatchesThePublishedTab,
  JANUARY_TO_JUNE_2026,
  PUBLISHED_EXTRACTION,
  readParamsFor,
  renderTab
} from './published-workbook-test-helpers.js'
import { createInMemoryOrganisationsRepository } from '#repositories/organisations/inmemory.js'

const organisationBuilders = createOrganisationBuilders()
const insertAccreditedOperator =
  createAccreditedOperatorInserter(organisationBuilders)

/** @import ExcelJS from 'exceljs' */
/** @import { YearMonth } from '#common/helpers/dates/year-month.js' */
/** @import { Material, RegulatorValue } from '#domain/organisations/model.js' */
/** @import { SummaryLogRowStateEntry } from '#waste-records/index.js' */
/** @import { OrganisationAdministrationRepository } from '#repositories/organisations/administration-port.js' */

const JANUARY_TO_MARCH_2026 = ['2026-01', '2026-02', '2026-03'].map(toYearMonth)

const HEADING_ROW = 9
const FIRST_FIGURE_COLUMN = 3

/**
 * @typedef {Pick<ReturnType<typeof readParamsFor>,
 *   'ledgerRepository' | 'summaryLogRowStatesRepository' | 'organisationReadRepository' | 'reportsRepository' | 'served' | 'laggingStores'
 * > & { organisationAdministrationRepository: OrganisationAdministrationRepository }} Register
 */

/** @returns {Register} */
const emptyRegister = () => {
  const {
    ledgerRepository,
    summaryLogRowStatesRepository,
    organisationReadRepository,
    reportsRepository,
    served,
    laggingStores
  } = readParamsFor([])
  return {
    served,
    laggingStores,
    ledgerRepository,
    summaryLogRowStatesRepository,
    organisationAdministrationRepository: createInMemoryOrganisationsRepository(
      []
    )(),
    organisationReadRepository,
    reportsRepository
  }
}

/** @type {SummaryLogRowStateEntry['classification']} */
const STAMPED_EXCLUDED = {
  outcome: WASTE_BALANCE_OUTCOME.EXCLUDED,
  reasons: [],
  transactionAmount: 0
}

/**
 * A received load complete enough for the waste balance to credit it.
 *
 * @param {string} rowId
 * @param {string} date
 * @param {number} tonnage
 * @returns {SummaryLogRowStateEntry}
 */
const receivedRow = (rowId, date, tonnage) => ({
  rowId,
  processingType: PROCESSING_TYPES.REPROCESSOR_INPUT,
  wasteRecordType: WASTE_RECORD_TYPE.RECEIVED,
  data: {
    DATE_RECEIVED_FOR_REPROCESSING: date,
    EWC_CODE: '15 01 02',
    DESCRIPTION_WASTE: 'Packaging',
    WERE_PRN_OR_PERN_ISSUED_ON_THIS_WASTE: 'No',
    GROSS_WEIGHT: tonnage + 1,
    TARE_WEIGHT: 1,
    PALLET_WEIGHT: 0,
    NET_WEIGHT: tonnage,
    BAILING_WIRE_PROTOCOL: 'No',
    HOW_DID_YOU_CALCULATE_RECYCLABLE_PROPORTION: 'Sampling',
    WEIGHT_OF_NON_TARGET_MATERIALS: 0,
    RECYCLABLE_PROPORTION_PERCENTAGE: 100,
    TONNAGE_RECEIVED_FOR_RECYCLING: tonnage
  },
  classification: STAMPED_EXCLUDED
})

/**
 * @param {string} rowId
 * @param {string} date
 * @param {number} tonnage
 * @returns {SummaryLogRowStateEntry}
 */
const sentOnRow = (rowId, date, tonnage) => ({
  rowId,
  processingType: PROCESSING_TYPES.REPROCESSOR_INPUT,
  wasteRecordType: WASTE_RECORD_TYPE.SENT_ON,
  data: {
    DATE_LOAD_LEFT_SITE: date,
    TONNAGE_OF_UK_PACKAGING_WASTE_SENT_ON: tonnage
  },
  classification: STAMPED_EXCLUDED
})

/**
 * An accredited reprocessor, which has submitted a summary log of the rows
 * given to its regulator, the Environment Agency unless another is given.
 *
 * @param {Register} register
 * @param {{ material: Material, regulator?: RegulatorValue, validFrom?: string, rows?: SummaryLogRowStateEntry[] }} operator
 */
const seedOperator = async (
  {
    organisationAdministrationRepository,
    summaryLogRowStatesRepository,
    ledgerRepository,
    served,
    laggingStores
  },
  { material, regulator = REGULATOR.EA, validFrom, rows = [] }
) => {
  const { ledgerId, servedOrganisation } = await insertAccreditedOperator(
    organisationAdministrationRepository,
    regulator,
    { material, validFrom }
  )
  served.add(servedOrganisation)
  const summaryLogId = `log-${ledgerId.registrationNumber}`

  await seedSummaryLogRowStates(
    summaryLogRowStatesRepository,
    laggingStores,
    ledgerId,
    rows,
    summaryLogId
  )
  await ledgerRepository.appendEvents([
    partialMock(
      buildLedgerEvent({
        ...ledgerId,
        number: 1,
        payload: { summaryLogId, creditTotal: 0 }
      })
    )
  ])
  await laggingStores.settled()
}

/**
 * The operators with nothing reported, enough of them that the material's
 * figures identify none of them.
 *
 * @param {Register} register
 * @param {{ material: Material, regulator?: RegulatorValue }} operator
 */
const seedSilentOperators = async (register, operator) => {
  for (let count = 0; count < 3; count++) {
    await seedOperator(register, operator)
  }
}

/**
 * A register shaped like the published file: three accredited reprocessors
 * for each material it shows, except glass-other, which has one and so is
 * merged, and none for fibre-based composite.
 */
const publishedRegister = async () => {
  const register = emptyRegister()
  for (const [material] of WASTE_BALANCE_MATERIALS) {
    if (material === GLASS_RECYCLING_PROCESS.GLASS_OTHER) {
      await seedOperator(register, { material })
    } else if (material !== MATERIAL.FIBRE) {
      await seedSilentOperators(register, { material })
    }
  }
  return register
}

/**
 * The tab for the months, in full unless asked for redacted.
 *
 * @param {YearMonth[]} months
 * @param {Register} register
 * @param {boolean} [redacted]
 */
const render = async (months, register, redacted = false) => {
  const contents = {
    ...frameOf({ months, now: PUBLISHED_EXTRACTION }),
    figures: await readMarketInsightsFigures({
      ...readParamsFor(months),
      ...register
    }),
    redacted
  }
  return renderTab((workbook) => addWasteBalance(workbook, contents))
}

/**
 * The published tab with a note that says nothing of glass-other, since the
 * merged row's label says what it is.
 *
 * @param {ExcelJS.Worksheet} published
 */
const withoutTheGlassOtherSentence = (published) => {
  const note = published.getCell('A1')
  const { value } = note
  assert(value !== null && typeof value === 'object' && 'richText' in value)
  const { richText } = value
  const glassOtherSentence = richText.at(-1)
  expect(glassOtherSentence?.text).toBe(
    '\nData for ‘glass-other’ has not been split by accreditation type to protect commercial data for identifiable operators.'
  )
  const withoutIt = richText.slice(0, -1)
  const last = withoutIt.at(-1)
  assertPresent(last)
  note.value = {
    richText: [
      ...withoutIt.slice(0, -1),
      { ...last, text: last.text.trimEnd() }
    ]
  }
}

/**
 * The labels of every row under the headings.
 *
 * @param {ExcelJS.Worksheet} worksheet
 */
const rowLabels = (worksheet) => {
  /** @type {ExcelJS.CellValue[][]} */
  const labels = []
  for (
    let row = HEADING_ROW + 1;
    worksheet.getCell(row, 1).value !== null;
    row++
  ) {
    labels.push([
      worksheet.getCell(row, 1).value,
      worksheet.getCell(row, 2).value
    ])
  }
  return labels
}

/**
 * The figures of the row with the given labels, each month then the total.
 *
 * @param {ExcelJS.Worksheet} worksheet
 * @param {YearMonth[]} months
 * @param {[string, string]} labels
 */
const figuresOfRow = (worksheet, months, [material, type]) => {
  const index = rowLabels(worksheet).findIndex(
    ([materialLabel, typeLabel]) =>
      materialLabel === material && typeLabel === type
  )
  expect(index).not.toBe(-1)
  return Array.from(
    { length: months.length + 1 },
    (_, column) =>
      worksheet.getCell(HEADING_ROW + 1 + index, FIRST_FIGURE_COLUMN + column)
        .value
  )
}

const TOTAL = 'total'

/**
 * Every figure on the tab, read the way a reader of the file would: the
 * material and accreditation type labelling its row, and the month or total
 * heading its column.
 *
 * @param {ExcelJS.Worksheet} worksheet
 * @returns {Record<string, unknown>} keyed by column, material and type
 */
const figuresOnTab = (worksheet) => {
  const materialLabelled = new Map(
    WASTE_BALANCE_MATERIALS.map(([material, label]) => [label, material])
  )
  const typeLabelled = new Map(
    WASTE_BALANCE_ROWS.map(([type, label]) => [label, type])
  )
  /** @type {Record<string, unknown>} */
  const figures = {}
  rowLabels(worksheet).forEach(([materialLabel, typeLabel], index) => {
    const material = materialLabelled.get(String(materialLabel))
    const type = typeLabelled.get(String(typeLabel))
    const row = HEADING_ROW + 1 + index
    for (
      let column = FIRST_FIGURE_COLUMN;
      worksheet.getCell(HEADING_ROW, column).value !== null;
      column++
    ) {
      const heading = worksheet.getCell(HEADING_ROW, column).value
      const key =
        heading instanceof Date ? heading.toISOString().slice(0, 7) : TOTAL
      figures[`${key} ${material} ${type}`] = worksheet.getCell(
        row,
        column
      ).value
    }
  })
  return figures
}

/**
 * Asserts the tab shows every net credit and total the waste balance route
 * serves for the period, and leaves out only rows at zero throughout.
 *
 * @param {ExcelJS.Worksheet} worksheet
 * @param {YearMonth[]} months
 * @param {Register} register
 */
const expectTheServedFigures = async (worksheet, months, register) => {
  const { data } = await buildWasteBalanceTable({
    ...readParamsFor(months),
    ...register
  })
  const columns = [
    ...months.map((month) => ({
      key: month,
      figures: data.months[month].figures
    })),
    { key: TOTAL, figures: data.period.figures }
  ]
  const servedFigures = Object.fromEntries(
    columns.flatMap(({ key, figures }) =>
      Object.entries(figures).flatMap(([material, byType]) =>
        Object.entries(byType).map(([type, { netCredit }]) => [
          `${key} ${material} ${type}`,
          netCredit
        ])
      )
    )
  )
  const leftOut = Object.fromEntries(
    Object.keys(servedFigures).map((key) => [key, 0])
  )

  expect({ ...leftOut, ...figuresOnTab(worksheet) }).toEqual(servedFigures)
}

describe('the waste balance tab', () => {
  itMatchesThePublishedTab(
    WORKSHEET_NAME.WASTE_BALANCE,
    async () => render(JANUARY_TO_JUNE_2026, await publishedRegister()),
    withoutTheGlassOtherSentence
  )

  it('links the note to its GOV.UK page', async () => {
    const worksheet = await render(JANUARY_TO_JUNE_2026, emptyRegister())

    expect(worksheet.getCell('A1').hyperlink).toBe(
      'https://www.gov.uk/government/publications/packaging-waste-data-reported-by-reprocessors-and-exporters'
    )
  })

  it('puts the total after the last month, however long the period', async () => {
    const worksheet = await render(JANUARY_TO_MARCH_2026, emptyRegister())

    expect(worksheet.getCell('F9').value).toBe('Total')
  })

  describe('over a register with net credit', () => {
    /** @type {Register} */
    let register
    /** @type {ExcelJS.Worksheet} */
    let worksheet

    beforeAll(async () => {
      register = emptyRegister()
      await seedOperator(register, {
        material: MATERIAL.PLASTIC,
        rows: [
          receivedRow('row-1', '2026-02-10', 40.25),
          receivedRow('row-2', '2026-03-10', 100.5),
          sentOnRow('row-3', '2026-03-25', 30.1)
        ]
      })
      await seedSilentOperators(register, { material: MATERIAL.PLASTIC })
      await seedOperator(register, {
        material: GLASS_RECYCLING_PROCESS.GLASS_OTHER,
        rows: [receivedRow('row-1', '2026-01-15', 12)]
      })
      worksheet = await render(JANUARY_TO_MARCH_2026, register)
    })

    it('prints each net credit and total as the waste balance route serves them', async () => {
      await expectTheServedFigures(worksheet, JANUARY_TO_MARCH_2026, register)
    })

    it('prints the net credit of each month, then of the period', () => {
      expect(
        figuresOfRow(worksheet, JANUARY_TO_MARCH_2026, [
          'Plastic',
          'Reprocessor'
        ])
      ).toEqual([0, 40.25, 70.4, 110.65])
    })

    it('prints a material whose figures would identify an operator as one "Exp & Rep" row, in place of its two', () => {
      expect(rowLabels(worksheet)).toEqual([
        ['Glass-other', 'Exp & Rep'],
        ['Plastic', 'Exporter'],
        ['Plastic', 'Reprocessor']
      ])
      expect(
        figuresOfRow(worksheet, JANUARY_TO_MARCH_2026, [
          'Glass-other',
          'Exp & Rep'
        ])
      ).toEqual([12, 0, 0, 12])
    })

    it('sets the figures as whole tonnes', () => {
      expect(worksheet.getCell('D12').numFmt).toBe('#,##0')
      expect(worksheet.getCell('F12').numFmt).toBe('#,##0')
    })
  })

  it('lists only the materials the period has an accredited operator for, each accreditation type at zero where nothing was reported', async () => {
    const register = emptyRegister()
    await seedSilentOperators(register, { material: MATERIAL.WOOD })
    await seedSilentOperators(register, { material: MATERIAL.ALUMINIUM })

    const worksheet = await render(JANUARY_TO_MARCH_2026, register)

    expect(rowLabels(worksheet)).toEqual([
      ['Aluminium', 'Exporter'],
      ['Aluminium', 'Reprocessor'],
      ['Wood', 'Exporter'],
      ['Wood', 'Reprocessor']
    ])
    await expectTheServedFigures(worksheet, JANUARY_TO_MARCH_2026, register)
  })

  it('lists the materials of operators in every UK nation', async () => {
    const register = emptyRegister()
    await seedOperator(register, {
      material: MATERIAL.STEEL,
      regulator: REGULATOR.SEPA,
      rows: [receivedRow('row-1', '2026-01-15', 9)]
    })
    await seedOperator(register, {
      material: MATERIAL.WOOD,
      regulator: REGULATOR.NRW
    })

    const worksheet = await render(JANUARY_TO_MARCH_2026, register)

    expect(rowLabels(worksheet)).toEqual([
      ['Steel', 'Exp & Rep'],
      ['Wood', 'Exp & Rep']
    ])
    await expectTheServedFigures(worksheet, JANUARY_TO_MARCH_2026, register)
  })

  describe('redacted', () => {
    /** @type {ExcelJS.Worksheet} */
    let redacted
    /** @type {ExcelJS.Worksheet} */
    let full

    beforeAll(async () => {
      const register = emptyRegister()
      await seedOperator(register, {
        material: MATERIAL.PLASTIC,
        rows: [receivedRow('row-1', '2026-02-10', 40.25)]
      })
      await seedOperator(register, { material: MATERIAL.PLASTIC })
      await seedOperator(register, {
        material: MATERIAL.PLASTIC,
        validFrom: '2026-02-01'
      })
      await seedOperator(register, {
        material: MATERIAL.STEEL,
        rows: [receivedRow('row-1', '2026-03-10', 5)]
      })
      await seedOperator(register, {
        material: MATERIAL.WOOD,
        rows: [receivedRow('row-1', '2026-02-10', 12)]
      })
      await seedOperator(register, { material: MATERIAL.WOOD })
      await seedOperator(register, { material: MATERIAL.WOOD })
      redacted = await render(JANUARY_TO_MARCH_2026, register, true)
      full = await render(JANUARY_TO_MARCH_2026, register)
    })

    it('merges the same rows in full as redacted', () => {
      expect(rowLabels(full)).toEqual(rowLabels(redacted))
      expect(rowLabels(redacted)).toEqual([
        ['Plastic', 'Exp & Rep'],
        ['Steel', 'Exp & Rep'],
        ['Wood', 'Exporter'],
        ['Wood', 'Reprocessor']
      ])
    })

    it('shows "[c]" for every net credit and total of a merged row still from fewer than three operators accredited, zeros included', () => {
      expect(
        figuresOfRow(full, JANUARY_TO_MARCH_2026, ['Steel', 'Exp & Rep'])
      ).toEqual([0, 0, 5, 5])
      expect(
        figuresOfRow(redacted, JANUARY_TO_MARCH_2026, ['Steel', 'Exp & Rep'])
      ).toEqual(['[c]', '[c]', '[c]', '[c]'])
    })

    it('aligns "[c]" right, like the numbers beside it', () => {
      const index = rowLabels(redacted).findIndex(
        ([material, type]) => material === 'Steel' && type === 'Exp & Rep'
      )
      expect(
        redacted.getCell(HEADING_ROW + 1 + index, FIRST_FIGURE_COLUMN).alignment
          ?.horizontal
      ).toBe('right')
    })

    it('shows every net credit and total with three operators accredited', () => {
      expect(
        figuresOfRow(redacted, JANUARY_TO_MARCH_2026, ['Wood', 'Reprocessor'])
      ).toEqual([0, 12, 0, 12])
    })

    it("judges each month's net credit of a merged row on that month's operators, and the total on the period's", () => {
      // Plastic's third reprocessor is accredited from February, so its
      // January figure comes from two operators and the row merges.
      expect(
        figuresOfRow(full, JANUARY_TO_MARCH_2026, ['Plastic', 'Exp & Rep'])
      ).toEqual([0, 40.25, 0, 40.25])
      expect(
        figuresOfRow(redacted, JANUARY_TO_MARCH_2026, ['Plastic', 'Exp & Rep'])
      ).toEqual(['[c]', 40.25, 0, 40.25])
    })

    it('shows a net credit and total with no operator accredited and nothing in it', () => {
      expect(
        figuresOfRow(redacted, JANUARY_TO_MARCH_2026, ['Wood', 'Exporter'])
      ).toEqual([0, 0, 0, 0])
    })
  })

  it('lists a material the published file does not, after those it does', async () => {
    const register = emptyRegister()
    await seedOperator(register, {
      material: MATERIAL.FIBRE,
      rows: [receivedRow('row-1', '2026-02-10', 7)]
    })
    await seedSilentOperators(register, { material: MATERIAL.FIBRE })
    await seedSilentOperators(register, { material: MATERIAL.WOOD })

    const worksheet = await render(JANUARY_TO_MARCH_2026, register)

    expect(rowLabels(worksheet)).toEqual([
      ['Wood', 'Exporter'],
      ['Wood', 'Reprocessor'],
      ['Fibre-based composite', 'Exporter'],
      ['Fibre-based composite', 'Reprocessor']
    ])
    expect(
      figuresOfRow(worksheet, JANUARY_TO_MARCH_2026, [
        'Fibre-based composite',
        'Reprocessor'
      ])
    ).toEqual([0, 7, 0, 7])
  })
})
