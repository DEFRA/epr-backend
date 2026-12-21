/**
 * @typedef {import('#packaging-recycling-notes/repository/port.js').PackagingRecyclingNotesRepository} PackagingRecyclingNotesRepository
 * @typedef {import('#packaging-recycling-notes/repository/ledger-checkpoints/port.js').PrnLedgerCheckpointsRepository} PrnLedgerCheckpointsRepository
 * @typedef {import('#packaging-recycling-notes/repository/port.js').AccreditationTonnage['numbers']} PrnLedgerNumbers
 */

/**
 * A PRN stored with part of its ledger missing names no ledger, so the sweep
 * cannot check it.
 *
 * @param {Partial<PrnLedgerNumbers>} numbers
 * @returns {numbers is PrnLedgerNumbers}
 */
const namesALedger = (numbers) =>
  Boolean(
    numbers.organisationNumber &&
    numbers.registrationNumber &&
    numbers.accreditationNumber
  ) && Number.isInteger(numbers.year)

/**
 * Lists the ledger of every PRN stored before the create route listed each
 * new PRN's ledger, once. It reads every PRN, so it runs only until it has
 * recorded that it is done.
 *
 * @param {{ prnRepository: PackagingRecyclingNotesRepository, checkpointsRepository: PrnLedgerCheckpointsRepository }} deps
 * @returns {Promise<number | null>} the number of ledgers listed, or `null`
 *   when they were already seeded
 */
export const seedLedgerCheckpoints = async ({
  prnRepository,
  checkpointsRepository
}) => {
  if (await checkpointsRepository.ledgersSeeded()) {
    return null
  }

  const ledgerIds = (
    await prnRepository.sumTonnageByAccreditation({ excludeStatuses: [] })
  )
    .map(({ numbers }) => numbers)
    .filter(namesALedger)

  for (const ledgerId of ledgerIds) {
    await checkpointsRepository.registerLedger(ledgerId)
  }
  await checkpointsRepository.markLedgersSeeded()

  return ledgerIds.length
}
