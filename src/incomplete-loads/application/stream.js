import { accreditationHeldIn } from '#application/summary-logs/classification-context.js'
import { nextYear } from '#common/helpers/dates/year.js'
import { PROCESSING_TYPES } from '#domain/summary-logs/meta-fields.js'
import {
  hasTemplate,
  tableSchemasOf
} from '#domain/summary-logs/table-schemas/index.js'

/**
 * @import { YearLinking } from '#domain/summary-logs/table-schemas/index.js'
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
  { accredited, ...registrationKeys }
) => {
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

/**
 * How the next year's template of the stream's kind links to the year's
 * loads, when it does.
 *
 * @param {Pick<IncompleteLoadsKey, 'accredited' | 'year'>} key
 * @returns {YearLinking | null}
 */
export const laterYearLinkingOf = ({ accredited, year }) => {
  const processingType = accredited
    ? PROCESSING_TYPES.EXPORTER
    : PROCESSING_TYPES.EXPORTER_REGISTERED_ONLY
  const laterYear = nextYear(year)
  if (!hasTemplate(laterYear, processingType)) {
    return null
  }
  return (
    Object.values(tableSchemasOf(laterYear, processingType)).find(
      ({ linking }) => linking !== undefined
    )?.linking ?? null
  )
}
