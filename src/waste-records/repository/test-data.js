import { randomInt } from 'node:crypto'

import { ORG_ID_START_NUMBER } from '#common/enums/index.js'
import { ROW_OUTCOME } from '#summary-logs/domain/table-schemas/validation-pipeline.js'
import { PROCESSING_TYPES } from '#summary-logs/domain/meta-fields.js'
import { WASTE_RECORD_TYPE } from '#waste-records/domain/model.js'
import {
  toAccreditationNumber,
  toOrganisationNumber,
  toRegistrationNumber
} from '#domain/organisations/numbers.js'
import { toSummaryLogFileId } from '#summary-logs/domain/ids.js'
import { utcYearOf } from '#common/helpers/dates/year.js'
import { isSameLedger } from '#waste-balances/repository/ledger-schema.js'

/** @import { WasteBalanceLedgerId } from '#waste-balances/repository/ledger-schema.js' */
/** @import { OrganisationNumber } from '#domain/organisations/numbers.js' */
/** @import { SummaryLogRowStatesRepository } from './port.js' */
/** @import { SummaryLogRowStateEntry } from './schema.js' */
/** @import { LaggingStores } from '#common/helpers/lagging-store.js' */

/**
 * Build a summary-log row state document (insert shape — no `id`).
 * Defaults to an INCLUDED received-waste row in one submission's membership.
 * @param {object} [overrides]
 */
export const buildSummaryLogRowState = (overrides = {}) => ({
  ...DEFAULT_LEDGER_ID,
  wasteRecordType: WASTE_RECORD_TYPE.RECEIVED,
  rowId: 'row-1',
  processingType: PROCESSING_TYPES.REPROCESSOR_INPUT,
  data: { supplierName: 'Acme', tonnage: 10 },
  classification: {
    outcome: ROW_OUTCOME.INCLUDED,
    reasons: [],
    transactionAmount: 10
  },
  summaryLogIds: ['log-1'],
  ...overrides
})

/**
 * Build a per-row entry as produced by the 1.1 classification list — the
 * shape `upsertSummaryLogRowStates` consumes (no ledger-identity fields, no membership).
 * @param {object} [overrides]
 */
export const buildSummaryLogRowStateEntry = (overrides = {}) => ({
  rowId: 'row-1',
  wasteRecordType: WASTE_RECORD_TYPE.RECEIVED,
  processingType: PROCESSING_TYPES.REPROCESSOR_INPUT,
  data: { supplierName: 'Acme', tonnage: 10 },
  classification: {
    outcome: ROW_OUTCOME.INCLUDED,
    reasons: [],
    transactionAmount: 10
  },
  ...overrides
})

/**
 * Build where a linked row was filled in from: a 2026 row state, with nothing
 * supplied on the linked row unless overridden.
 *
 * @param {Partial<import('./schema.js').RowStateLink>} [overrides]
 * @returns {import('./schema.js').RowStateLink}
 */
export const buildRowStateLink = (overrides = {}) => ({
  year: utcYearOf('2026-01-01'),
  rowId: '1500',
  rowStateId: 'state-1500',
  suppliedFields: [],
  ...overrides
})

export const CONCURRENT_WRITERS = 20

export const DEFAULT_YEAR = utcYearOf('2026-01-01')

/**
 * A random organisation number, so test files sharing a database don't
 * collide.
 *
 * @returns {OrganisationNumber}
 */
export const anotherOrganisationNumber = () =>
  toOrganisationNumber(String(ORG_ID_START_NUMBER + randomInt(0, 100000)))

/** @type {Readonly<WasteBalanceLedgerId>} */
export const DEFAULT_LEDGER_ID = Object.freeze({
  organisationNumber: anotherOrganisationNumber(),
  registrationNumber: toRegistrationNumber('REG-1'),
  accreditationNumber: toAccreditationNumber('ACC-1'),
  year: DEFAULT_YEAR
})

/**
 * Stores the row states a test needs under one summary log, and waits until
 * every one can be read.
 *
 * @param {SummaryLogRowStatesRepository} repository
 * @param {Pick<LaggingStores, 'settled'>} laggingStores - the test's lagging stores, which hold the repository's store
 * @param {WasteBalanceLedgerId} ledgerId
 * @param {SummaryLogRowStateEntry[]} entries
 * @param {string} summaryLogId
 */
export const seedSummaryLogRowStates = async (
  repository,
  laggingStores,
  ledgerId,
  entries,
  summaryLogId
) => {
  await repository.upsertSummaryLogRowStates(
    ledgerId,
    entries,
    toSummaryLogFileId(summaryLogId)
  )
  await laggingStores.settled()
}

/**
 * The row states a ledger holds under one summary log, once every write so far
 * has settled.
 *
 * @param {SummaryLogRowStatesRepository} repository
 * @param {Pick<LaggingStores, 'settled'>} laggingStores - the test's lagging stores, which hold the repository's store
 * @param {WasteBalanceLedgerId} ledgerId
 * @param {string} summaryLogId
 */
export const storedRowStates = async (
  repository,
  laggingStores,
  ledgerId,
  summaryLogId
) => {
  await laggingStores.settled()
  const rowStates = await repository.findRowStatesForSummaryLogFile(
    ledgerId.organisationNumber,
    ledgerId.registrationNumber,
    toSummaryLogFileId(summaryLogId)
  )
  return rowStates.filter((rowState) => isSameLedger(rowState, ledgerId))
}
