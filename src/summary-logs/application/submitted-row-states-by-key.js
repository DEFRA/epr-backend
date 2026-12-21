import {
  summaryLogRowStatesForLedger,
  recordKey
} from '#waste-records/index.js'
import {
  pickLedgerId,
  latestSubmittedSummaryLog
} from '#waste-balances/index.js'

/** @import {SummaryLogRowStatesRepository} from '#waste-records/index.js' */
/** @import {WasteBalanceLedgerRepository} from '#waste-balances/index.js' */
/** @import {SubmittedSummaryLog} from './validate-issue-logging.js' */

/**
 * Loads the registration's row state at its latest submitted summary log, keyed
 * by `recordKey` — the baseline the check-page projections
 * classify this upload's rows against.
 *
 * @param {{
 *   ledgerRepository: WasteBalanceLedgerRepository,
 *   summaryLogRowStatesRepository: SummaryLogRowStatesRepository,
 *   summaryLog: SubmittedSummaryLog
 * }} params
 * @returns {Promise<Map<string, import('#waste-records/index.js').WasteRecordState>>}
 */
export const loadSubmittedRowStatesByKey = async ({
  ledgerRepository,
  summaryLogRowStatesRepository,
  summaryLog
}) => {
  const submittedRowStates = await summaryLogRowStatesForLedger({
    ...pickLedgerId(summaryLog),
    ledgerRepository,
    latestSubmittedSummaryLog,
    summaryLogRowStatesRepository
  })

  return new Map(
    submittedRowStates.map((state) => [
      recordKey(state.wasteRecordType, state.rowId),
      state
    ])
  )
}
