import { accreditationHeldIn } from '#application/summary-logs/classification-context.js'

/**
 * @import { OrganisationReadRepository } from '#organisation-read-model/index.js'
 * @import { WasteBalanceLedgerId } from '#waste-balances/repository/ledger-schema.js'
 * @import { IncompleteLoadsKey } from './status.js'
 */

/**
 * Reads the accreditation held in the year as validation does, so the two
 * agree on which stream a later year's rows link to.
 *
 * @param {OrganisationReadRepository} organisationReadRepository
 * @param {IncompleteLoadsKey} key
 * @returns {Promise<WasteBalanceLedgerId | null>}
 */
export const ledgerIdOf = async (
  organisationReadRepository,
  { organisationNumber, registrationNumber, accredited, year }
) => {
  const registrationKeys = { organisationNumber, registrationNumber, year }
  if (!accredited) {
    return { ...registrationKeys, accreditationNumber: null }
  }
  const accreditation = await accreditationHeldIn({
    organisationReadRepository,
    ...registrationKeys
  })
  return (
    accreditation && {
      ...registrationKeys,
      accreditationNumber: accreditation.accreditationNumber
    }
  )
}
