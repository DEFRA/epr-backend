import { createInMemoryOrganisationReadRepository } from './inmemory.js'
import { REG_ACCRED_ACCREDITATION_YEAR } from '../domain/model.js'
import {
  toAccreditationNumber,
  toOrganisationNumber
} from '#domain/organisations/numbers.js'
import { utcYearOf } from '#common/helpers/dates/year.js'
import { standingByYear } from '#organisation-read-model/domain/registration-standing.js'

/** @import { Organisation, ReprocessorAccreditation, ExporterAccreditation, ReprocessorRegistration, ExporterRegistration, RegistrationCommon, Status, StatusTimeline } from '#organisation-read-model/domain/model.js' */
/** @import { StandingSource } from '#organisation-read-model/domain/registration-standing.js' */
/** @import { OrganisationReadRepository } from './port.js' */
/** @import { Year } from '#common/helpers/dates/year.js' */

/**
 * Organisations, registrations and accreditations built directly in the read
 * model's shape, for tests that seed the in-memory organisation read
 * repository.
 */

let organisationSequence = 600000
let accreditationSequence = 9000000000

/** @returns {Organisation['organisationNumber']} */
export const nextReadOrganisationNumber = () => {
  const number = organisationSequence
  organisationSequence += 1
  return toOrganisationNumber(String(number))
}

/**
 * A number no other default accreditation holds.
 *
 * @returns {ReprocessorAccreditation['accreditationNumber']}
 */
export const nextReadAccreditationNumber = () => {
  const number = accreditationSequence
  accreditationSequence += 1
  return toAccreditationNumber(`A26ER${number}PL`)
}

/**
 * A timeline approved from the start of `approvedAt`.
 *
 * @param {string} approvedAt - a calendar date, such as '2026-02-01'
 * @returns {StatusTimeline<'approved'>}
 */
export const approvedTimelineFrom = (approvedAt) => [
  { status: 'approved', at: new Date(approvedAt).toISOString() }
]

/**
 * An approved status, approved and recorded from the start of `approvedAt`.
 *
 * @param {string} approvedAt - a calendar date, such as '2026-02-01'
 * @returns {Status<'approved'>}
 */
export const approvedStatusFrom = (approvedAt) => ({
  current: 'approved',
  lastUpdatedAt: new Date(approvedAt).toISOString(),
  timeline: approvedTimelineFrom(approvedAt)
})

const contact = {
  email: 'luke.skywalker@starwars.com',
  fullName: 'Luke Skywalker',
  phone: '1234567890'
}

/**
 * @param {Partial<ReprocessorAccreditation>} [overrides]
 * @returns {ReprocessorAccreditation}
 */
export const buildReadAccreditation = (overrides = {}) => ({
  accreditationNumber: nextReadAccreditationNumber(),
  prnIssuance: { tonnageBand: 'over_10000' },
  status: approvedStatusFrom('2026-07-01'),
  year: utcYearOf('2026-07-01'),
  ...overrides
})

/**
 * @param {Partial<ExporterAccreditation>} [overrides]
 * @returns {ExporterAccreditation}
 */
export const buildReadExporterAccreditation = (overrides = {}) => ({
  ...buildReadAccreditation(),
  overseasSites: {},
  ...overrides
})

/**
 * Accreditations as a registration holds them, each under its own year.
 *
 * @template {{ year: Year }} A
 * @param {...A} accreditations
 * @returns {Record<Year, A>}
 */
export const accreditationsByYear = (...accreditations) =>
  /** @type {Record<Year, A>} */ (
    Object.fromEntries(
      accreditations.map((accreditation) => [accreditation.year, accreditation])
    )
  )

/**
 * The registration with its standing worked out up to the end of `year`, as
 * the read model serves it while `year` is open.
 *
 * @template {StandingSource} R
 * @param {R} registration
 * @param {Year} year
 * @returns {R & Pick<RegistrationCommon, 'standingByDate'>}
 */
export const withStandingThrough = (registration, year) => ({
  ...registration,
  standingByDate: standingByYear(registration, year)
})

/**
 * The registration with its standing worked out from the registration's and
 * its accreditations' timelines, for every year up to the last one they name.
 * So an accredited registration is accredited from its accreditation's
 * approval, as the mapper would make it.
 *
 * @template {StandingSource} R
 * @param {R} registration
 * @returns {R & Pick<RegistrationCommon, 'standingByDate'>}
 */
const withStanding = (registration) => {
  const lastYear = Math.max(
    ...[
      ...Object.keys(registration.accreditations),
      ...registration.status.timeline.map(({ at }) => at)
    ].map(utcYearOf)
  )
  return withStandingThrough(registration, utcYearOf(`${lastYear}-12-31`))
}

const commonRegistrationDefaults = () => ({
  applicationContactDetails: contact,
  approvedPersons: [contact],
  status: approvedStatusFrom('2026-02-01'),
  submittedToRegulator: { code: /** @type {const} */ ('ea') },
  submitterContactDetails: contact,
  accreditations: {}
})

/**
 * An approved registration from 2026-02-01, its standing following from its
 * timeline and accreditations.
 *
 * @param {Partial<Omit<ReprocessorRegistration, 'standingByDate'>>} [overrides]
 * @returns {ReprocessorRegistration}
 */
export const buildReadReprocessorRegistration = (overrides = {}) =>
  withStanding({
    ...commonRegistrationDefaults(),
    material: /** @type {const} */ ('glass_re_melt'),
    reprocessingType: /** @type {const} */ ('input'),
    site: {
      address: {
        line1: '7 Glass processing site',
        town: 'London',
        postcode: 'SW2A 0AA'
      }
    },
    wasteProcessingType: /** @type {const} */ ('reprocessor'),
    ...overrides
  })

/**
 * An approved registration from 2026-02-01, its standing following from its
 * timeline and accreditations.
 *
 * @param {Partial<Omit<ExporterRegistration, 'standingByDate'>>} [overrides]
 * @returns {ExporterRegistration}
 */
export const buildReadExporterRegistration = (overrides = {}) =>
  withStanding({
    ...commonRegistrationDefaults(),
    material: /** @type {const} */ ('plastic'),
    overseasSites: {},
    wasteProcessingType: /** @type {const} */ ('exporter'),
    ...overrides
  })

/**
 * @param {Partial<Organisation>} [overrides]
 * @returns {Organisation}
 */
export const buildReadOrganisation = (overrides = {}) => ({
  organisationNumber: nextReadOrganisationNumber(),
  name: 'ACME ltd',
  status: approvedStatusFrom('2026-01-15'),
  submittedToRegulator: { code: 'ea' },
  submitterContactDetails: contact,
  users: [],
  version: 1,
  registrations: {},
  ...overrides
})

/**
 * The read model's view of an organisation built by `createApprovedOrgBuilder`:
 * one input reprocessor registered as `REG<organisationNumber>` and
 * accredited as `ACC<organisationNumber>`, both approved from `validFrom`,
 * the first day of `year` unless given. Its standing runs to the end of
 * `openYear`, or of the last year its timelines name.
 *
 * @param {{
 *   organisationNumber?: Organisation['organisationNumber'],
 *   year?: number,
 *   validFrom?: string,
 *   openYear?: Year,
 *   overrides?: Partial<Omit<ReprocessorRegistration, 'standingByDate'>>
 * }} [options]
 * @returns {Organisation}
 */
export const buildReadApprovedOrganisation = ({
  organisationNumber = nextReadOrganisationNumber(),
  year = 2026,
  validFrom = `${year}-01-01`,
  openYear,
  overrides = {}
} = {}) => {
  const approved = approvedStatusFrom(validFrom)
  const registration = buildReadReprocessorRegistration({
    status: approved,
    accreditations: accreditationsByYear(
      buildReadAccreditation({
        accreditationNumber: toAccreditationNumber(`ACC${organisationNumber}`),
        status: approved,
        year: utcYearOf(`${year}-01-01`)
      })
    ),
    ...overrides
  })
  return buildReadOrganisation({
    organisationNumber,
    registrations: {
      [`REG${organisationNumber}`]: openYear
        ? withStandingThrough(registration, openYear)
        : registration
    }
  })
}

/**
 * Organisations a test builds one at a time, and an in-memory read repository
 * serving them. The repository reads the organisations live, so one added
 * after `repository()` is called is still served by it.
 */
export const servedOrganisations = () => {
  /** @type {Organisation[]} */
  const held = []
  const current = () => createInMemoryOrganisationReadRepository(held)()
  /** @type {OrganisationReadRepository} */
  const repository = {
    findByOrganisationNumberInAllYears: (organisationNumber) =>
      current().findByOrganisationNumberInAllYears(organisationNumber),
    findByOrganisationNumberInYear: (organisationNumber, year) =>
      current().findByOrganisationNumberInYear(organisationNumber, year),
    find: (params) => current().find(params),
    findAllInAllYears: () => current().findAllInAllYears(),
    findAllInYear: (year) => current().findAllInYear(year)
  }
  return {
    /** @param {Organisation} organisation */
    add: (organisation) => {
      held.push(organisation)
      return organisation
    },
    /** @param {Parameters<typeof buildReadApprovedOrganisation>[0]} [options] */
    approved: (options) => {
      const organisation = buildReadApprovedOrganisation(options)
      held.push(organisation)
      return organisation
    },
    repository: () => repository
  }
}

/**
 * The number of the organisation's only registration, as report keys take it.
 *
 * @param {Organisation} organisation
 */
export const registrationOf = (organisation) => ({
  registrationNumber: Object.keys(organisation.registrations)[0]
})

/**
 * An organisation the read model serves under the same organisation and
 * registration numbers as `keys`, with a default approved registration for
 * each. Only the numbers are taken from `keys`.
 *
 * @param {{
 *   organisationNumber: Organisation['organisationNumber'],
 *   registrations: Array<{ registrationNumber?: string | null, wasteProcessingType?: string }>
 * }} keys
 * @returns {Organisation}
 */
export const buildReadOrganisationWithNumbersOf = ({
  organisationNumber,
  registrations
}) =>
  buildReadOrganisation({
    organisationNumber,
    registrations: Object.fromEntries(
      registrations.flatMap(({ registrationNumber, wasteProcessingType }) =>
        registrationNumber
          ? [
              [
                registrationNumber,
                wasteProcessingType === 'exporter'
                  ? buildReadExporterRegistration()
                  : buildReadReprocessorRegistration()
              ]
            ]
          : []
      )
    )
  })

/**
 * The repository while the Registration and Accreditation service is down,
 * once the year it serves is open. A read in all years, or in that year, loads
 * from it, so it fails, while a read in any other year is served as before.
 *
 * @param {OrganisationReadRepository} repository
 * @returns {OrganisationReadRepository}
 */
export const whileRegAccredIsDown = (repository) => ({
  ...repository,
  findByOrganisationNumberInAllYears: async () => {
    throw new Error('Registration and Accreditation service unavailable')
  },
  findByOrganisationNumberInYear: async (organisationNumber, year) => {
    if (year === REG_ACCRED_ACCREDITATION_YEAR) {
      throw new Error('Registration and Accreditation service unavailable')
    }
    return repository.findByOrganisationNumberInYear(organisationNumber, year)
  }
})
