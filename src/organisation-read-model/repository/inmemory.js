import { organisationInYear } from './organisation-in-year.js'
import { findPage } from './inmemory-find.js'
import { toRegistrationNumber } from '#domain/organisations/numbers.js'

/** @import { Organisation } from '#organisation-read-model/domain/model.js' */
/** @import { OrganisationReadRepository } from './port.js' */
/** @import { OrganisationNumber } from '#domain/organisations/numbers.js' */

/**
 * What the organisations repository's search reads, taken from an
 * organisation in the read model's shape, with the organisation alongside.
 *
 * @param {Organisation} organisation
 */
const searchable = (organisation) => ({
  organisationNumber: organisation.organisationNumber,
  companyDetails: { name: organisation.name },
  registrations: Object.keys(organisation.registrations).map((number) => ({
    registrationNumber: toRegistrationNumber(number)
  })),
  accreditations: Object.values(organisation.registrations).flatMap(
    (registration) =>
      Object.values(registration.accreditations).map(
        ({ accreditationNumber }) => ({ accreditationNumber })
      )
  ),
  organisation
})

/**
 * Holds organisations already in the read model's shape, and serves them as
 * given. A read in a year serves each organisation in
 * that year, as the MongoDB adapter does.
 *
 * It searches through `inmemory-find.js`, which matches criteria as the MongoDB adapter's filter does. Unlike
 * the MongoDB adapter, which searches and counts organisations as they are
 * stored, it searches what the read model serves: what the model leaves out is
 * neither found nor counted, and an external accreditation is both found by
 * `find` and served from it.
 *
 * @param {Organisation[]} [organisations]
 * @returns {() => OrganisationReadRepository}
 */
export const createInMemoryOrganisationReadRepository = (
  organisations = []
) => {
  const held = structuredClone(organisations)

  /** @param {OrganisationNumber} organisationNumber */
  const findHeld = (organisationNumber) => {
    const found = held.find(
      (candidate) => candidate.organisationNumber === organisationNumber
    )
    return found ? structuredClone(found) : null
  }

  return () => ({
    findByOrganisationNumberInAllYears: async (organisationNumber) =>
      findHeld(organisationNumber),

    findByOrganisationNumberInYear: async (organisationNumber, year) => {
      const organisation = findHeld(organisationNumber)
      return organisation && organisationInYear(organisation, year)
    },

    find: async (params) => {
      const { items, ...page } = findPage(held.map(searchable), params)
      return { ...page, items: items.map(({ organisation }) => organisation) }
    },

    findAllInAllYears: async () => structuredClone(held),

    findAllInYear: async (year) =>
      structuredClone(held).map((organisation) =>
        organisationInYear(organisation, year)
      )
  })
}
