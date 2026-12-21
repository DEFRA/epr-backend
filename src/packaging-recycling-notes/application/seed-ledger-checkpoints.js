import { mapInSequence } from '#common/helpers/map-in-sequence.js'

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
 * Lists the ledger of every stored PRN that the create route did not list:
 * those stored before it listed ledgers, and those an instance running the
 * older code stores during a rolling deploy. A listed ledger keeps its
 * checkpoint. It reads every PRN on every start, so it is temporary.
 *
 * @param {{ prnRepository: PackagingRecyclingNotesRepository, checkpointsRepository: PrnLedgerCheckpointsRepository }} deps
 * @returns {Promise<number>} the number of ledgers that hold a stored PRN
 */
export const seedLedgerCheckpoints = async ({
  prnRepository,
  checkpointsRepository
}) => {
  const ledgerIds = (
    await prnRepository.sumTonnageByAccreditation({ excludeStatuses: [] })
  )
    .map(({ numbers }) => numbers)
    .filter(namesALedger)

  await mapInSequence(ledgerIds, (ledgerId) =>
    checkpointsRepository.registerLedger(ledgerId)
  )

  return ledgerIds.length
}
