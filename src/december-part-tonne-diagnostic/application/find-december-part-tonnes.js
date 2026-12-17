import { utcYearOf } from '#common/helpers/dates/year.js'
import { toDecimal } from '#common/helpers/decimal-utils.js'
import { indexByLedger } from '#waste-balances/application/read-model-accreditations.js'
import { availableForPool } from '#waste-balances/domain/pool-balances.js'
import { POOL, ledgerKey } from '#waste-balances/repository/ledger-schema.js'

/** @import { OrganisationReadRepository } from '#organisation-read-model/index.js' */
/** @import { LedgerAccreditation } from '#waste-balances/application/read-model-accreditations.js' */
/** @import { WasteBalanceLedgerId } from '#waste-balances/repository/ledger-schema.js' */
/** @import { WasteBalanceLedgerRepository } from '#waste-balances/repository/ledger-port.js' */

const YEAR = utcYearOf('2026-01-01')

/**
 * @typedef {Omit<WasteBalanceLedgerId, 'year'> & {
 *   material: string,
 *   wasteProcessingType: string,
 *   nonDecemberAvailable: number,
 *   decemberAvailable: number,
 *   affected: boolean
 * }} DecemberPartTonnes
 */

/**
 * @typedef {{ material: string, withDecemberBalance: number, affected: number }} MaterialPartTonnes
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
      withDecemberBalance: 0,
      affected: 0
    }
    total.withDecemberBalance += 1
    total.affected += affected ? 1 : 0
    totals.set(material, total)
  }
  return [...totals.values()].sort((a, b) =>
    a.material.localeCompare(b.material)
  )
}

/**
 * Every 2026 accreditation holding a December waste balance, with its
 * available balance in each pool at its latest ledger event, and whether the
 * pools' part-tonnes strand a tonne between them.
 *
 * @param {{
 *   organisationReadRepository: Pick<OrganisationReadRepository, 'findAllInYear'>,
 *   ledgerRepository: Pick<WasteBalanceLedgerRepository, 'findLatestInLedgers'>
 * }} dependencies
 * @returns {Promise<{ accreditations: DecemberPartTonnes[], materials: MaterialPartTonnes[] }>}
 */
export const findDecemberPartTonnes = async ({
  organisationReadRepository,
  ledgerRepository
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

  /** @type {DecemberPartTonnes[]} */
  const accreditations = []
  for (const event of latestEvents) {
    const decemberAvailable = availableForPool(
      event.closingBalance,
      POOL.DECEMBER
    )
    if (decemberAvailable > 0) {
      const { registration } = /** @type {LedgerAccreditation} */ (
        ledgers.get(ledgerKey(event))
      )
      const nonDecemberAvailable = availableForPool(event.closingBalance)
      accreditations.push({
        organisationNumber: event.organisationNumber,
        registrationNumber: event.registrationNumber,
        accreditationNumber: event.accreditationNumber,
        material: registration.material,
        wasteProcessingType: registration.wasteProcessingType,
        nonDecemberAvailable,
        decemberAvailable,
        affected: strandsATonne(nonDecemberAvailable, decemberAvailable)
      })
    }
  }

  return { accreditations, materials: totalByMaterial(accreditations) }
}
