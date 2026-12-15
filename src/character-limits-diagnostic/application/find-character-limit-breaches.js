import { utcYearOf } from '#common/helpers/dates/year.js'
import {
  findSchemaByWasteRecordType,
  tableSchemasOf
} from '#domain/summary-logs/table-schemas/index.js'
import { filterToFilled } from '#domain/summary-logs/table-schemas/validation-pipeline.js'
import { ledgerKey } from '#waste-balances/repository/ledger-schema.js'

/** @import { TableSchema } from '#domain/summary-logs/table-schemas/index.js' */
/** @import { WasteBalanceLedgerId } from '#waste-balances/repository/ledger-schema.js' */
/** @import { WasteBalanceLedgerRepository } from '#waste-balances/repository/ledger-port.js' */
/** @import { SubmittedRowState, SummaryLogRowStatesRepository } from '#waste-records/index.js' */

const SUBMITTED_YEAR = utcYearOf('2026-01-01')
const LIMITS_YEAR = utcYearOf('2027-01-01')

/**
 * @typedef {WasteBalanceLedgerId & {
 *   processingType: string,
 *   tableName: string,
 *   field: string,
 *   limit: number,
 *   longest: number,
 *   rowCount: number
 * }} CharacterLimitBreach
 */

/**
 * @typedef {{ ledgers: number, rows: number, breaches: CharacterLimitBreach[] }} CharacterLimitBreaches
 */

/**
 * The columns of a row longer than the 2027 template's table allows them.
 * Every 2026 table has a 2027 counterpart.
 *
 * @param {SubmittedRowState} rowState
 * @returns {{ tableName: string, field: string, limit: number, length: number }[]}
 */
const overLimitColumnsOf = ({ processingType, wasteRecordType, data }) => {
  const { tableName, schema } =
    /** @type {{ tableName: string, schema: TableSchema }} */ (
      findSchemaByWasteRecordType(
        wasteRecordType,
        tableSchemasOf(LIMITS_YEAR, processingType)
      )
    )
  const { error } = schema.validationSchema.validate(
    filterToFilled(data, schema.unfilledValues),
    { abortEarly: false }
  )
  return (error?.details ?? [])
    .filter(({ type }) => type === 'string.max')
    .map(({ path, context }) => {
      const field = String(path[0])
      return {
        tableName,
        field,
        limit: /** @type {{ limit: number }} */ (context).limit,
        length: String(data[field]).length
      }
    })
}

/**
 * @param {CharacterLimitBreach} breach
 * @returns {string}
 */
const sortKeyOf = ({
  organisationNumber,
  registrationNumber,
  tableName,
  field
}) => [organisationNumber, registrationNumber, tableName, field].join('\u0000')

/**
 * Every 2026 value, in each ledger's latest submitted summary log, longer than
 * its column allows in the 2027 template, grouped by ledger, table and column.
 *
 * @param {{
 *   ledgerRepository: Pick<WasteBalanceLedgerRepository, 'findLatestSubmittedSummaryLogPerLedger'>,
 *   summaryLogRowStatesRepository: Pick<SummaryLogRowStatesRepository, 'streamRowStatesForSummaryLogs'>
 * }} repositories
 * @returns {Promise<CharacterLimitBreaches>}
 */
export const findCharacterLimitBreaches = async ({
  ledgerRepository,
  summaryLogRowStatesRepository
}) => {
  const latest = (
    await ledgerRepository.findLatestSubmittedSummaryLogPerLedger()
  ).filter(({ ledgerId }) => ledgerId.year === SUBMITTED_YEAR)

  /** @type {Map<string, CharacterLimitBreach>} */
  const breaches = new Map()
  let rows = 0

  for await (const rowState of summaryLogRowStatesRepository.streamRowStatesForSummaryLogs(
    latest.map(({ summaryLogId }) => summaryLogId)
  )) {
    rows += 1
    for (const { tableName, field, limit, length } of overLimitColumnsOf(
      rowState
    )) {
      const key = JSON.stringify([ledgerKey(rowState), tableName, field])
      const existing = breaches.get(key)
      breaches.set(key, {
        organisationNumber: rowState.organisationNumber,
        registrationNumber: rowState.registrationNumber,
        accreditationNumber: rowState.accreditationNumber,
        year: rowState.year,
        processingType: rowState.processingType,
        tableName,
        field,
        limit,
        longest: Math.max(existing?.longest ?? 0, length),
        rowCount: (existing?.rowCount ?? 0) + 1
      })
    }
  }

  return {
    ledgers: latest.length,
    rows,
    breaches: [...breaches.values()].sort((a, b) =>
      sortKeyOf(a).localeCompare(sortKeyOf(b))
    )
  }
}
