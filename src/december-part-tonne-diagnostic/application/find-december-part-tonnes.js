import { utcYearOf } from '#common/helpers/dates/year.js'
import { toDecimal } from '#common/helpers/decimal-utils.js'
import { PRN_STATUS } from '#packaging-recycling-notes/index.js'
import { indexByLedger } from '#waste-balances/application/read-model-accreditations.js'
import { availableForPool } from '#waste-balances/domain/pool-balances.js'
import { POOL, ledgerKey } from '#waste-balances/repository/ledger-schema.js'

/** @import { OrganisationReadRepository } from '#organisation-read-model/index.js' */
/** @import { PackagingRecyclingNotesRepository } from '#packaging-recycling-notes/index.js' */
/** @import { LedgerAccreditation } from '#waste-balances/application/read-model-accreditations.js' */
/** @import { WasteBalanceLedgerId } from '#waste-balances/repository/ledger-schema.js' */
/** @import { WasteBalanceLedgerRepository } from '#waste-balances/repository/ledger-port.js' */
/** @import { Year } from '#common/helpers/dates/year.js' */

const YEAR = utcYearOf('2026-01-01')

/** @typedef {Awaited<ReturnType<PackagingRecyclingNotesRepository['sumTonnageByAccreditation']>>[number]['tonnageByStatus']} TonnageByStatus */

/** @param {TonnageByStatus} tonnageByStatus */
const prnTonnageColumns = (tonnageByStatus) => ({
  awaitingAuthorisationTonnage:
    tonnageByStatus[PRN_STATUS.AWAITING_AUTHORISATION] ?? 0,
  awaitingAcceptanceTonnage:
    tonnageByStatus[PRN_STATUS.AWAITING_ACCEPTANCE] ?? 0,
  awaitingCancellationTonnage:
    tonnageByStatus[PRN_STATUS.AWAITING_CANCELLATION] ?? 0,
  acceptedTonnage: tonnageByStatus[PRN_STATUS.ACCEPTED] ?? 0,
  cancelledTonnage: tonnageByStatus[PRN_STATUS.CANCELLED] ?? 0
})

/**
 * @typedef {Omit<WasteBalanceLedgerId, 'year'> & {
 *   accreditationStatus: string,
 *   material: string,
 *   wasteProcessingType: string,
 *   nonDecemberAvailable: number,
 *   decemberAvailable: number,
 *   affected: boolean
 * } & ReturnType<typeof prnTonnageColumns>} DecemberPartTonnes
 */

/**
 * @typedef {{ material: string, withDecemberAvailable: number, affected: number }} MaterialPartTonnes
 */

/**
 * PRNs are raised in whole tonnes against each pool separately, so a tonne is
 * stranded when the two pools' part-tonnes add up to one or more.
 *
 * @param {number} nonDecember
 * @param {number} december
 */
const strandsATonne = (nonDecember, december) =>
  nonDecember > 0 &&
  toDecimal(nonDecember)
    .plus(december)
    .floor()
    .gt(toDecimal(nonDecember).floor().plus(toDecimal(december).floor()))

/** @param {DecemberPartTonnes[]} accreditations */
const totalByMaterial = (accreditations) => {
  /** @type {Map<string, MaterialPartTonnes>} */
  const totals = new Map()
  for (const { material, affected } of accreditations) {
    const total = totals.get(material) ?? {
      material,
      withDecemberAvailable: 0,
      affected: 0
    }
    total.withDecemberAvailable += 1
    total.affected += affected ? 1 : 0
    totals.set(material, total)
  }
  return [...totals.values()].sort((a, b) =>
    a.material.localeCompare(b.material)
  )
}

/**
 * @param {{
 *   organisationReadRepository: Pick<OrganisationReadRepository, 'findAllInYear'>,
 *   ledgerRepository: Pick<WasteBalanceLedgerRepository, 'findLatestInLedgers'>,
 *   packagingRecyclingNotesRepository: Pick<PackagingRecyclingNotesRepository, 'sumTonnageByAccreditation'>
 * }} dependencies
 * @returns {Promise<{ year: Year, accreditations: DecemberPartTonnes[], materials: MaterialPartTonnes[] }>}
 */
export const findDecemberPartTonnes = async ({
  organisationReadRepository,
  ledgerRepository,
  packagingRecyclingNotesRepository
}) => {
  const ledgers = indexByLedger(
    await organisationReadRepository.findAllInYear(YEAR)
  )

  const latestEvents = await ledgerRepository.findLatestInLedgers(
    [...ledgers.values()].map(
      ({ organisation, registrationNumber, accreditation }) => ({
        organisationNumber: organisation.organisationNumber,
        registrationNumber,
        accreditationNumber: accreditation.accreditationNumber,
        year: YEAR
      })
    )
  )

  /** @type {Map<string, TonnageByStatus>} */
  const prnTonnage = new Map(
    (
      await packagingRecyclingNotesRepository.sumTonnageByAccreditation({
        excludeStatuses: [PRN_STATUS.DELETED, PRN_STATUS.DISCARDED]
      })
    ).map(({ numbers, tonnageByStatus }) => [
      ledgerKey(numbers),
      tonnageByStatus
    ])
  )

  /** @type {DecemberPartTonnes[]} */
  const accreditations = []
  for (const { value: event } of latestEvents) {
    const decemberAvailable = availableForPool(
      event.closingBalance,
      POOL.DECEMBER
    )
    if (decemberAvailable > 0) {
      const { registration, accreditation } =
        /** @type {LedgerAccreditation} */ (ledgers.get(ledgerKey(event)))
      const nonDecemberAvailable = availableForPool(event.closingBalance)
      accreditations.push({
        organisationNumber: event.organisationNumber,
        registrationNumber: event.registrationNumber,
        accreditationNumber: event.accreditationNumber,
        accreditationStatus: accreditation.status.current,
        material: registration.material,
        wasteProcessingType: registration.wasteProcessingType,
        nonDecemberAvailable,
        decemberAvailable,
        affected: strandsATonne(nonDecemberAvailable, decemberAvailable),
        ...prnTonnageColumns(prnTonnage.get(ledgerKey(event)) ?? {})
      })
    }
  }

  return {
    year: YEAR,
    accreditations,
    materials: totalByMaterial(accreditations)
  }
}
