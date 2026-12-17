import { isDeepStrictEqual } from 'node:util'

import { WASTE_BALANCE_OUTCOME } from '#waste-balances/domain/waste-balance-classification.js'

/**
 * @import { RowClassification, RowStateLink } from '../repository/schema.js'
 * @import { WasteBalanceLedgerId } from '#waste-balances/repository/ledger-schema.js'
 * @import { SummaryLogFileId } from '#summary-logs/domain/ids.js'
 * @import { WasteRecordType } from '../domain/model.js'
 */

/**
 * One stored state of a duplicated row, with the time its document was first
 * written.
 *
 * @typedef {{
 *   id: string,
 *   writtenAt: Date,
 *   processingType: string,
 *   data: Record<string, unknown>,
 *   link?: RowStateLink,
 *   classification: RowClassification
 * }} StoredRowState
 */

/**
 * A row that holds more than one state under one summary log.
 *
 * @typedef {{
 *   fileId: SummaryLogFileId,
 *   ledgerId: WasteBalanceLedgerId,
 *   wasteRecordType: WasteRecordType,
 *   rowId: string,
 *   states: StoredRowState[]
 * }} DuplicatedRow
 */

/** @param {StoredRowState} state */
const isExcludedWithoutReasons = ({ classification }) =>
  classification.outcome === WASTE_BALANCE_OUTCOME.EXCLUDED &&
  classification.reasons.length === 0

/**
 * The state live submission wrote, where the row's states show it. Until 20
 * July the live path stamped a row it excluded from the waste balance with no
 * reasons, while the July backfill let the table's classifier stamp its
 * reasons. So the live state is the only one excluded with no reasons.
 *
 * @param {StoredRowState[]} states
 * @returns {StoredRowState | undefined}
 */
export const findLiveState = (states) => {
  const candidates = states.filter(isExcludedWithoutReasons)
  return candidates.length === 1 ? candidates[0] : undefined
}

const CLASSIFICATION_PARTS = /** @type {const} */ ([
  'outcome',
  'reasons',
  'transactionAmount'
])

/**
 * @param {StoredRowState[]} states
 * @param {(state: StoredRowState) => unknown} read
 */
const differ = (states, read) =>
  states.some((state) => !isDeepStrictEqual(read(state), read(states[0])))

/**
 * @param {string} name
 * @param {(state: StoredRowState) => unknown} read
 * @returns {[string, (state: StoredRowState) => unknown]}
 */
const fieldReader = (name, read) => [name, read]

/**
 * The names of the fields in which the states differ, never their values.
 *
 * @param {StoredRowState[]} states
 * @returns {string[]}
 */
export const differingFields = (states) => {
  const dataFields = [
    ...new Set(states.flatMap((state) => Object.keys(state.data)))
  ]
  const readers = [
    fieldReader('processingType', (state) => state.processingType),
    fieldReader('link', (state) => state.link),
    ...CLASSIFICATION_PARTS.map((part) =>
      fieldReader(
        `classification.${part}`,
        (state) => state.classification[part]
      )
    ),
    ...dataFields.map((field) =>
      fieldReader(`data.${field}`, (state) => state.data[field])
    )
  ]
  return readers
    .filter(([, read]) => differ(states, read))
    .map(([name]) => name)
    .sort((a, b) => a.localeCompare(b))
}
