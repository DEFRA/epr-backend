import { utcYearOf } from '#common/helpers/dates/year.js'
import {
  findSchemaByWasteRecordType,
  tableSchemasOf
} from '#summary-logs/domain/table-schemas/index.js'
import { filterToFilled } from '#summary-logs/domain/table-schemas/validation-pipeline.js'
import { ledgerKey } from '#waste-balances/repository/ledger-schema.js'

/** @import { ProcessingType } from '#summary-logs/domain/meta-fields.js' */
/** @import { TableSchema } from '#summary-logs/domain/table-schemas/index.js' */
/** @import { WasteBalanceLedgerId } from '#waste-balances/repository/ledger-schema.js' */
/** @import { WasteBalanceLedgerRepository } from '#waste-balances/repository/ledger-port.js' */
/** @import { SubmittedRowState, SummaryLogRowStatesRepository } from '#waste-records/index.js' */

const SUBMITTED_YEAR = utcYearOf('2026-01-01')
const LIMITS_YEAR = utcYearOf('2027-01-01')

/**
 * @typedef {WasteBalanceLedgerId & {
 *   processingType: ProcessingType,
 *   tableName: string,
 *   field: string,
 *   testOrganisation: boolean,
 *   limit: number,
 *   longest: number,
 *   rowCount: number
 * }} CharacterLimitBreach
 */

/**
 * @typedef {{ ledgers: number, rows: number, columnsOverLimit: number, breaches: CharacterLimitBreach[] }} CharacterLimitBreaches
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
  /** @type {Map<string, number>} */
  const limits = new Map()
  for (const { type, path, context } of error?.details ?? []) {
    if (type === 'string.max') {
      const field = String(path[0])
      const { limit } = /** @type {{ limit: number }} */ (context)
      limits.set(field, Math.min(limits.get(field) ?? limit, limit))
    }
  }
  return [...limits].map(([field, limit]) => ({
    tableName,
    field,
    limit,
    length: String(data[field]).length
  }))
}

/**
 * Every 2026 value, in each ledger's latest submitted summary log, longer than
 * its column allows in the 2027 template, grouped by ledger, table and column.
 * The ledger and row counts leave out test organisations.
 *
 * @param {{
 *   ledgerRepository: Pick<WasteBalanceLedgerRepository, 'findLatestSubmittedSummaryLogPerLedger'>,
 *   summaryLogRowStatesRepository: Pick<SummaryLogRowStatesRepository, 'streamRowStatesForSummaryLogs'>,
 *   testOrganisationNumbers: ReadonlySet<string>
 * }} dependencies
 * @returns {Promise<CharacterLimitBreaches>}
 */
export const findCharacterLimitBreaches = async ({
  ledgerRepository,
  summaryLogRowStatesRepository,
  testOrganisationNumbers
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
    const testOrganisation = testOrganisationNumbers.has(
      rowState.organisationNumber
    )
    rows += testOrganisation ? 0 : 1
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
        testOrganisation,
        limit,
        longest: Math.max(existing?.longest ?? 0, length),
        rowCount: (existing?.rowCount ?? 0) + 1
      })
    }
  }

  return {
    ledgers: latest.filter(
      ({ ledgerId }) =>
        !testOrganisationNumbers.has(ledgerId.organisationNumber)
    ).length,
    rows,
    columnsOverLimit: [...breaches.values()].filter(
      ({ testOrganisation }) => !testOrganisation
    ).length,
    breaches: [...breaches.values()]
  }
}
