/**
 * The current waste balance for a registration or accreditation, read from its
 * ledger. The ledger is the sole record of the balance: the latest event's
 * closing balance is the resolved amount, its `number` is the head, and the
 * latest `summary-log-submitted` event supplies the running credit total. One
 * read returns both events, so the credit total is the one the head counts. A
 * registration or accreditation with no events yet has no balance, so this
 * resolves to `null`.
 *
 * The ledger id on the result is the caller's own, not recovered from the
 * latest event.
 *
 * @param {import('../repository/ledger-port.js').WasteBalanceLedgerRepository} ledgerRepository
 * @param {import('../repository/ledger-schema.js').WasteBalanceLedgerId} ledgerId - The
 *   registration or accreditation whose ledger is read.
 * @param {import('../repository/ledger-port.js').LedgerReadOptions} [readOptions]
 * @returns {Promise<import('../domain/model.js').WasteBalance | null>}
 */
export const currentWasteBalance = async (
  ledgerRepository,
  ledgerId,
  readOptions
) => {
  const { value: head } = await ledgerRepository.findLedgerHead(
    ledgerId,
    readOptions
  )

  if (!head) {
    return null
  }

  const { latest, latestSubmission } = head

  const submissionPayload =
    /** @type {import('../repository/ledger-schema.js').SummaryLogSubmittedPayload} */ (
      latestSubmission?.payload
    )
  const creditTotal = latestSubmission ? submissionPayload.creditTotal : 0
  const decemberCreditTotal = latestSubmission
    ? (submissionPayload.decemberCreditTotal ?? 0)
    : 0

  return {
    ...ledgerId,
    amount: latest.closingBalance.amount,
    availableAmount: latest.closingBalance.availableAmount,
    // Pass the December portion through as-is: absent when the balance has none.
    decemberAmount: latest.closingBalance.decemberAmount,
    decemberAvailableAmount: latest.closingBalance.decemberAvailableAmount,
    eventNumber: latest.number,
    creditTotal,
    decemberCreditTotal
  }
}
