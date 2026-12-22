import { ZERO_BALANCE } from '../repository/ledger-schema.js'
import {
  WASTE_BALANCE_TRANSFER_STATUS,
  transferWasteBalance
} from '../domain/commands.js'

/**
 * @import { WasteBalanceTransferDecision, WasteBalanceTransferRequest } from '../domain/commands.js'
 * @import { LedgerEvent } from '../repository/ledger-port.js'
 * @import { LedgerUserSummary, WasteBalanceLedgerId, WasteBalanceTransferredPayload } from '../repository/ledger-schema.js'
 * @import { createWasteBalanceService } from './waste-balance-service.js'
 */

/**
 * A transfer is stale when the ledger has moved past the version the client
 * based it on, so the figures the operator confirmed may no longer hold.
 */
export const WASTE_BALANCE_TRANSFER_OUTCOME = Object.freeze(
  /** @type {const} */ ({ ...WASTE_BALANCE_TRANSFER_STATUS, STALE: 'stale' })
)

/**
 * @typedef {{ status: typeof WASTE_BALANCE_TRANSFER_OUTCOME.COMMITTED, event: LedgerEvent, transfer: WasteBalanceTransferredPayload }
 *   | { status: typeof WASTE_BALANCE_TRANSFER_OUTCOME.STALE, head: number }
 *   | Extract<WasteBalanceTransferDecision, { status: typeof WASTE_BALANCE_TRANSFER_STATUS.REJECTED }>} WasteBalanceTransferOutcome
 */

/**
 * Commit a transfer the operator confirmed against the version of the ledger
 * they were shown. The read waits for that version, so only a ledger that has
 * moved past it is stale (ADR 0063). The version is compared against the read the append is
 * bound to, so a write that lands after that read still fails the append with
 * a `LedgerSlotConflictError` (ADR-0036), which the caller surfaces.
 *
 * @param {{
 *   wasteBalanceService: Pick<ReturnType<typeof createWasteBalanceService>, 'readBalanceForUpdate'>,
 *   ledgerId: WasteBalanceLedgerId,
 *   basedOn: number,
 *   request: WasteBalanceTransferRequest,
 *   user: LedgerUserSummary
 * }} params
 * @returns {Promise<WasteBalanceTransferOutcome>}
 */
export const commitWasteBalanceTransfer = async ({
  wasteBalanceService,
  ledgerId,
  basedOn,
  request,
  user
}) => {
  const { balance, head, append } =
    await wasteBalanceService.readBalanceForUpdate(ledgerId, user, {
      minimumVersion: basedOn
    })
  if (head !== basedOn) {
    return { status: WASTE_BALANCE_TRANSFER_OUTCOME.STALE, head }
  }

  const decision = transferWasteBalance(balance ?? ZERO_BALANCE, request)
  if (decision.status === WASTE_BALANCE_TRANSFER_STATUS.REJECTED) {
    return decision
  }

  const [event] = await append(decision.events)
  return {
    status: WASTE_BALANCE_TRANSFER_OUTCOME.COMMITTED,
    event,
    transfer: decision.transfer
  }
}
