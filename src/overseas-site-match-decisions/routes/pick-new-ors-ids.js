import { StatusCodes } from 'http-status-codes'

import { utcYearOf } from '#common/helpers/dates/year.js'
import { jsonApiFailure } from '#common/helpers/json-api.js'
import { WASTE_PROCESSING_TYPE } from '#domain/organisations/model.js'
import { newOrsIds } from '../domain/new-ors-ids.js'
import { askRegistrationService, requestOf } from './ors-id-changes.js'

/** @import { TypedLogger } from '#common/hapi-types.js' */
/** @import { RegAccredApiConfig } from '#common/helpers/reg-accred-api.js' */
/** @import { OrganisationReadRepository } from '#organisation-read-model/index.js' */
/** @import { DecisionMaker, OrsIdMove, OverseasSiteMatchDecisionsRepository, OverseasSiteRecord } from '../repository/port.js' */
/** @import { RegistrationKey } from './ors-id-changes.js' */

/** The year whose ORS IDs the changes give back. */
const YEAR_OF_KEPT_ORS_IDS = utcYearOf('2026-01-01')

/**
 * The records of the registration's sites.
 *
 * @param {OverseasSiteMatchDecisionsRepository} repository
 * @param {RegistrationKey} registration
 */
export const recordsOfRegistration = async (repository, registration) =>
  (await repository.list()).filter(
    (site) =>
      site.organisationNumber === registration.organisationNumber &&
      site.registrationNumber === registration.registrationNumber
  )

/**
 * The 2026 ORS IDs re-ex holds for the registration.
 *
 * @param {OrganisationReadRepository} organisations
 * @param {RegistrationKey} registration
 */
const orsIdsOf2026 = async (
  organisations,
  { organisationNumber, registrationNumber }
) => {
  const organisation = await organisations.findByOrganisationNumberInYear(
    organisationNumber,
    YEAR_OF_KEPT_ORS_IDS
  )
  const registration = organisation?.registrations[registrationNumber]
  return registration?.wasteProcessingType === WASTE_PROCESSING_TYPE.EXPORTER
    ? Object.keys(registration.overseasSites)
    : []
}

/**
 * The ORS IDs the registration's copies had before each request on record, the
 * new ones picked for it, and the ones the registration service says they got.
 *
 * @param {OverseasSiteRecord[]} records
 */
const orsIdsOnRecord = (records) =>
  records
    .flatMap(({ application, earlierApplications = [] }) => [
      ...earlierApplications,
      ...(application ? [application] : [])
    ])
    .flatMap((application) => [
      ...application.moves.flatMap(({ from, picked }) =>
        picked === undefined ? [from] : [from, picked]
      ),
      ...(application.status === 'applied'
        ? application.pairs.map(({ to }) => to)
        : [])
    ])

/**
 * The moves, with a new ORS ID picked for each ORS ID they give up for one.
 * Only re-ex knows the 2026 sites the registration service does not hold, and
 * the registration service can give a copy back the ORS ID it gives up. So
 * each is above every ORS ID the registration service holds, which a dry run
 * tells, every one the moves change, every 2026 one re-ex holds, and every one
 * on record from an earlier request.
 *
 * @param {OrsIdMove[]} moves
 * @param {{
 *   registration: RegistrationKey
 *   records: OverseasSiteRecord[]
 *   appliedBy: DecisionMaker
 * }} correction
 * @param {{
 *   organisations: OrganisationReadRepository
 *   regAccredApi: RegAccredApiConfig
 *   logger: TypedLogger
 * }} services
 * @returns {Promise<OrsIdMove[]>}
 */
export const withNewOrsIdsPicked = async (
  moves,
  { registration, records, appliedBy },
  { organisations, regAccredApi, logger }
) => {
  const givenUp = new Set(
    moves.flatMap(({ from, to }) => (to === null ? [from] : []))
  )
  if (givenUp.size === 0) {
    return moves
  }

  const { pairs } = await askRegistrationService(
    regAccredApi,
    {
      registrationNumber: registration.registrationNumber,
      request: requestOf(moves),
      appliedBy
    },
    { dryRun: true, logger }
  )
  const picked = newOrsIds(givenUp.size, {
    offered: pairs.flatMap(({ from, to }) => (givenUp.has(from) ? [to] : [])),
    used: [
      ...moves.map(({ from }) => from),
      ...(await orsIdsOf2026(organisations, registration)),
      ...orsIdsOnRecord(records)
    ]
  })
  if (picked === null) {
    throw jsonApiFailure(StatusCodes.UNPROCESSABLE_ENTITY, [
      {
        code: 'no-new-ors-id-left',
        title:
          'The registration has no unused ORS ID above the ones its sites have had'
      }
    ])
  }

  const pickedFor = new Map(
    [...givenUp]
      .sort((a, b) => a.localeCompare(b))
      .map((from, index) => [from, picked[index]])
  )
  return moves.map((move) =>
    move.to === null ? { ...move, picked: pickedFor.get(move.from) } : move
  )
}
