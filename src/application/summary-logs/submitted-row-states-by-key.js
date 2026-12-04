import { summaryLogRowStatesForLedger } from '#waste-records/application/read-summary-log-row-states.js'
import { pickLedgerId } from '#waste-balances/repository/ledger-schema.js'
import { recordKey } from '#domain/waste-records/model.js'

/** @import {SummaryLogRowStatesRepository} from '#waste-records/repository/port.js' */
/** @import {WasteBalanceLedgerRepository} from '#waste-balances/repository/ledger-port.js' */
/** @import {SubmittedSummaryLog} from './validate-issue-logging.js' */

/**
 * Loads the registration's row state at its latest submitted summary log, keyed
 * by `${wasteRecordType}:${rowId}` — the baseline the check-page projections
 * classify this upload's rows against.
 *
 * @param {{
 *   ledgerRepository: WasteBalanceLedgerRepository,
 *   summaryLogRowStatesRepository: SummaryLogRowStatesRepository,
 *   summaryLog: SubmittedSummaryLog
 * }} params
 * @returns {Promise<Map<string, import('#waste-records/application/read-summary-log-row-states.js').WasteRecordState>>}
 */
export const loadSubmittedRowStatesByKey = async ({
  ledgerRepository,
  summaryLogRowStatesRepository,
  summaryLog
}) => {
  const submittedRowStates = await summaryLogRowStatesForLedger({
    ...pickLedgerId(summaryLog),
    ledgerRepository,
    summaryLogRowStatesRepository
  })

  return new Map(
    submittedRowStates.map((state) => [
      recordKey(state.wasteRecordType, state.rowId),
      state
    ])
  )
}
