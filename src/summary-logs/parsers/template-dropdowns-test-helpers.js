import ExcelJS from 'exceljs'
import unzipper from 'unzipper'

import { columnLetterToNumber } from '#common/helpers/spreadsheet/columns.js'
import { SKIP_EXAMPLE_ROW_TEXT } from '#summary-logs/domain/markers.js'

import { extractCellValue } from '#common/helpers/spreadsheet/cell-extractor.js'

/** @import { ParsedSummaryLog } from '#summary-logs/domain/extractor/port.js' */

/**
 * @typedef {{ table: string, field: string, cells: string, values: unknown[] }} TemplateDropdown
 * @typedef {{ formula: string, sqref: string }} ListDropdown
 * @typedef {{
 *   workbook: ExcelJS.Workbook,
 *   names: Map<string, string>,
 *   dropdowns: Map<string, ListDropdown[]>
 * }} Template
 */

const XML_ENTITIES = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&apos;': "'"
}

// The Cover's unchosen material: the only option that names no range
const MATERIAL_PLACEHOLDER = 'Choose material'

/** @param {string} text */
const decodeXml = (text) =>
  text.replaceAll(/&(amp|lt|gt|quot|apos);/g, (entity) => XML_ENTITIES[entity])

/**
 * @param {string} attributes - the attributes of one XML tag
 * @param {string} name
 */
const attribute = (attributes, name) =>
  new RegExp(String.raw`(?:^|\s)${name}="([^"]*)"`).exec(attributes)?.[1]

/**
 * @param {unzipper.CentralDirectory} zip
 * @param {string} path
 */
const readZipText = async (zip, path) => {
  const entry = zip.files.find((file) => file.path === path)
  if (!entry) {
    throw new Error(`Workbook has no ${path}`)
  }
  return (await entry.buffer()).toString('utf8')
}

/**
 * Each worksheet's XML part, keyed by sheet name.
 *
 * @param {unzipper.CentralDirectory} zip
 * @param {string} workbookXml
 * @returns {Promise<Map<string, string>>}
 */
const worksheetParts = async (zip, workbookXml) => {
  const rels = await readZipText(zip, 'xl/_rels/workbook.xml.rels')
  const targets = new Map(
    [...rels.matchAll(/<Relationship\b([^>]*)>/g)].map(([, attrs]) => [
      attribute(attrs, 'Id'),
      `xl/${attribute(attrs, 'Target')}`
    ])
  )
  return new Map(
    [...workbookXml.matchAll(/<sheet\b([^>]*)>/g)].map(([, attrs]) => [
      decodeXml(attribute(attrs, 'name') ?? ''),
      targets.get(attribute(attrs, 'r:id')) ?? ''
    ])
  )
}

/**
 * Workbook-wide defined names, such as `Basel` -> `Sheet1!$A$4:$FA$4`.
 *
 * @param {string} workbookXml
 * @returns {Map<string, string>}
 */
const definedNames = (workbookXml) =>
  new Map(
    [...workbookXml.matchAll(/<definedName\b([^>]*)>([^<]*)<\/definedName>/g)]
      .filter(([, attrs]) => attribute(attrs, 'localSheetId') === undefined)
      .map(([, attrs, ref]) => [attribute(attrs, 'name') ?? '', decodeXml(ref)])
  )

/**
 * The list dropdowns on one worksheet: both the standard kind and Excel's
 * extended kind (`x14:dataValidation`), which ExcelJS does not read and which
 * the templates use for `INDIRECT(Cover!$E$7)`.
 *
 * @param {string} sheetXml
 * @returns {ListDropdown[]}
 */
const listDropdowns = (sheetXml) => {
  const standard = [
    ...sheetXml.matchAll(
      /<dataValidation\b([^>]*)>([\s\S]*?)<\/dataValidation>/g
    )
  ].map(([, attrs, body]) => ({
    type: attribute(attrs, 'type'),
    formula: /<formula1>([\s\S]*?)<\/formula1>/.exec(body)?.[1],
    sqref: attribute(attrs, 'sqref')
  }))
  const extended = [
    ...sheetXml.matchAll(
      /<x14:dataValidation\b([^>]*)>([\s\S]*?)<\/x14:dataValidation>/g
    )
  ].map(([, attrs, body]) => ({
    type: attribute(attrs, 'type'),
    formula: /<x14:formula1>\s*<xm:f>([\s\S]*?)<\/xm:f>/.exec(body)?.[1],
    sqref: /<xm:sqref>([\s\S]*?)<\/xm:sqref>/.exec(body)?.[1]
  }))
  return [...standard, ...extended].flatMap(({ type, formula, sqref }) =>
    type === 'list' && formula && sqref
      ? [{ formula: decodeXml(formula), sqref }]
      : []
  )
}

/**
 * @param {string} cellRange - such as `V3:V15041` or `P3`
 */
const parseRange = (cellRange) => {
  const [from, to = from] = cellRange.replaceAll('$', '').split(':')
  const [, fromLetters, fromRow] = /^([A-Z]+)(\d+)$/.exec(from) ?? []
  const [, toLetters, toRow] = /^([A-Z]+)(\d+)$/.exec(to) ?? []
  if (!fromLetters || !toLetters) {
    throw new Error(`Unrecognised cell range ${cellRange}`)
  }
  return {
    fromColumn: columnLetterToNumber(fromLetters),
    toColumn: columnLetterToNumber(toLetters),
    fromRow: Number(fromRow),
    toRow: Number(toRow)
  }
}

/**
 * @param {string} ref - such as `Sheet1!$A$4:$FA$4`, `'My sheet'!A1` or `$A$1:$A$9`
 * @param {string} defaultSheet
 * @returns {[string, string]} the sheet name and the cell range
 */
const splitSheetRef = (ref, defaultSheet) => {
  const separator = ref.lastIndexOf('!')
  return separator === -1
    ? [defaultSheet, ref]
    : [
        ref.slice(0, separator).replaceAll(/^'|'$/g, ''),
        ref.slice(separator + 1)
      ]
}

/**
 * Reads cells the way the parser reads a cell holding a chosen value: dates
 * as calendar dates, formulas as their results, rich text as plain text.
 *
 * @param {Template} template
 * @param {string} ref
 * @param {string} defaultSheet
 * @returns {unknown[]}
 */
const readRange = ({ workbook }, ref, defaultSheet) => {
  const [sheetName, cellRange] = splitSheetRef(ref, defaultSheet)
  const sheet = workbook.getWorksheet(sheetName)
  if (!sheet) {
    throw new Error(`Unrecognised dropdown source ${ref}`)
  }
  const { fromColumn, toColumn, fromRow, toRow } = parseRange(cellRange)
  const values = []
  for (let row = fromRow; row <= toRow; row++) {
    for (let column = fromColumn; column <= toColumn; column++) {
      values.push(extractCellValue(sheet.getCell(row, column).value))
    }
  }
  return values.filter(
    (value) => value !== null && value !== undefined && value !== ''
  )
}

/**
 * @param {string} sqref - space-separated cell ranges
 * @param {string} cell
 */
const covers = (sqref, cell) => {
  const { fromColumn: column, fromRow: row } = parseRange(cell)
  return sqref
    .split(' ')
    .map(parseRange)
    .some(
      (range) =>
        column >= range.fromColumn &&
        column <= range.toColumn &&
        row >= range.fromRow &&
        row <= range.toRow
    )
}

/**
 * The values a dropdown offers.
 *
 * @param {Template} template
 * @param {string} formula
 * @param {string} sheetName - the sheet the dropdown is on
 * @returns {unknown[]}
 */
const resolveList = (template, formula, sheetName) => {
  if (formula.startsWith('"')) {
    // Excel stores a picked item without the space after its comma: picking
    // Yes from "Choose option, Yes,No" in Excel gives a cell of length 3.
    return formula
      .slice(1, -1)
      .split(',')
      .map((item) => item.trim())
  }

  const indirect = /^INDIRECT\((.+)\)$/.exec(formula)
  if (indirect) {
    // The referenced cell's own options each name a range, such as the
    // material chosen on the Cover naming its waste descriptions.
    const [optionsSheet, optionsCell] = splitSheetRef(indirect[1], sheetName)
    const options = template.dropdowns
      .get(optionsSheet)
      ?.find((dropdown) => covers(dropdown.sqref, optionsCell))
    if (!options) {
      throw new Error(`${indirect[1]} has no dropdown for ${formula}`)
    }
    return resolveList(template, options.formula, optionsSheet)
      .map(String)
      .filter((option) => option !== MATERIAL_PLACEHOLDER)
      .flatMap((option) => {
        const ref = template.names.get(option)
        if (!ref) {
          throw new Error(
            `${option} names no range, so ${formula} offers nothing for it`
          )
        }
        const values = readRange(template, ref, optionsSheet)
        if (values.length === 0) {
          throw new Error(
            `${option} names ${ref}, which is empty, so ${formula} offers nothing for it`
          )
        }
        return values
      })
  }

  return readRange(template, template.names.get(formula) ?? formula, sheetName)
}

/**
 * Whether a range reaches a row the parser reads as data: one below the
 * table's marker row that is not the template's example row.
 *
 * @param {{ fromRow: number, toRow: number }} range
 * @param {number} markerRow
 * @param {Set<number>} examples
 */
const readsDataRow = ({ fromRow, toRow }, markerRow, examples) => {
  const firstRow = Math.max(fromRow, markerRow + 1)
  const exampleRowsInRange = [...examples].filter(
    (row) => row >= firstRow && row <= toRow
  ).length
  return toRow - firstRow + 1 > exampleRowsInRange
}

/**
 * @param {ExcelJS.Worksheet} sheet
 * @returns {Set<number>} the rows the parser skips as the template's example
 */
const exampleRows = (sheet) => {
  const rows = new Set()
  sheet.eachRow((row, rowNumber) => {
    if (
      Array.isArray(row.values) &&
      row.values.includes(SKIP_EXAMPLE_ROW_TEXT)
    ) {
      rows.add(rowNumber)
    }
  })
  return rows
}

/**
 * Every list dropdown on a data table's columns, with the values it offers.
 * A dropdown that covers only the example row is left out, since the parser
 * skips that row.
 *
 * @param {Buffer} buffer - the template workbook
 * @param {ParsedSummaryLog} parsed - the template as the parser reads it
 * @returns {Promise<TemplateDropdown[]>}
 */
export const templateDropdowns = async (buffer, parsed) => {
  const zip = await unzipper.Open.buffer(buffer)
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(
    /** @type {import('exceljs').Buffer} */ (/** @type {unknown} */ (buffer))
  )
  const workbookXml = await readZipText(zip, 'xl/workbook.xml')

  /** @type {Template} */
  const template = {
    workbook,
    names: definedNames(workbookXml),
    dropdowns: new Map()
  }
  for (const [sheetName, part] of await worksheetParts(zip, workbookXml)) {
    template.dropdowns.set(
      sheetName,
      listDropdowns(await readZipText(zip, part))
    )
  }

  return Object.entries(parsed.data).flatMap(([table, section]) => {
    const { sheet: sheetName, row: markerRow, column } = section.location
    const firstColumn = columnLetterToNumber(column)
    const sheet = workbook.getWorksheet(sheetName)
    if (!sheet) {
      throw new Error(`Workbook has no worksheet ${sheetName}`)
    }
    const examples = exampleRows(sheet)

    return (template.dropdowns.get(sheetName) ?? []).flatMap(
      ({ formula, sqref }) =>
        sqref.split(' ').flatMap((cellRange) => {
          const range = parseRange(cellRange)
          if (!readsDataRow(range, markerRow, examples)) {
            return []
          }
          const fields = []
          for (let col = range.fromColumn; col <= range.toColumn; col++) {
            const field = section.headers[col - firstColumn]
            if (typeof field === 'string') {
              fields.push(field)
            }
          }
          return fields.map((field) => ({
            table,
            field,
            cells: cellRange,
            values: resolveList(template, formula, sheetName)
          }))
        })
    )
  })
}
