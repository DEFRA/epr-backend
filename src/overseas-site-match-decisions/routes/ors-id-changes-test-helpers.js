import { http, HttpResponse } from 'msw'

import {
  toOrganisationNumber,
  toRegistrationNumber
} from '#domain/organisations/numbers.js'
import {
  buildReadExporterRegistration,
  buildReadOrganisation,
  createInMemoryOrganisationReadRepository
} from '#organisation-read-model/test-support.js'
import { createTestServer } from '#test/create-test-server.js'
import { invalidArg } from '#test/type-helpers.js'
import { createInMemoryOverseasSiteMatchDecisionsRepository } from '../repository/inmemory.js'

/** @import { SetupServer } from 'msw/node' */
/** @import { RegAccredApiConfig } from '#common/helpers/reg-accred-api.js' */
/** @import { OrsIdPair, OverseasSiteMatchDecisionsRepository, OverseasSiteMatchDecisionsRepositoryFactory, PairOutcome } from '../repository/port.js' */

/** @type {RegAccredApiConfig} */
export const regAccredApi = {
  baseUrl: 'https://registration-service.test',
  clientId: 'epr-ReEx-Client',
  sharedSecret: 'secret',
  accreditationsPageSize: 100
}

export const ORGANISATION_NUMBER = '500001'

export const REGISTRATION_NUMBER = 'R27EX0000000001PL'

const ORS_IDS_URL = `${regAccredApi.baseUrl}/admin/registrations/:registrationNumber/overseas-sites/ors-ids`

export const changes = [
  {
    copy: { year: 2027, applicationReference: 'APP-0001', siteId: 7 },
    currentOrsId: '002',
    newOrsId: '004'
  },
  {
    copy: { year: 2027, applicationReference: 'APP-0001', siteId: 9 },
    currentOrsId: '004',
    newOrsId: null
  }
]

/** The pairs that ask which new ORS ID the registration service would give. */
export const askedPairs = [
  { from: '002', to: '004' },
  { from: '004', to: null }
]

/** The pairs that make the changes, with the new ORS ID epr-backend picks. */
export const pairs = [
  { from: '002', to: '004' },
  { from: '004', to: '011' }
]

/** What RA-867 says the registration service answers with. */
export const registrationServiceResult = {
  requestId: '6f1c2b9e-3d4a-4e5f-8a7b-9c0d1e2f3a4b',
  dryRun: false,
  changed: true,
  registrationNumber: REGISTRATION_NUMBER,
  pairs: [
    { from: '002', to: '004', outcome: 'corrected', years: [2027] },
    { from: '004', to: '011', outcome: 'corrected', years: [2027] }
  ],
  released: [],
  warnings: [],
  applications: [{ applicationReference: 'APP-0001', year: 2027 }]
}

/** What a dry run answers when it is asked for the new ORS ID. */
const offeredResult = {
  ...registrationServiceResult,
  dryRun: true,
  pairs: [
    { from: '002', to: '004', outcome: 'corrected', years: [2027] },
    { from: '004', to: '011', outcome: 'generated', years: [2027] }
  ]
}

/** What the registration service says it did, as the module holds it. */
export const appliedResult = {
  pairs: registrationServiceResult.pairs,
  released: [],
  warnings: [],
  applications: [{ year: 2027, applicationReference: 'APP-0001' }]
}

/**
 * Has the stand-in registration service answer every ORS ID call with
 * `respond`, and collects each request it receives.
 *
 * @param {SetupServer} mswServer
 * @param {() => Response | Promise<Response>} [respond]
 */
export const serveOrsIds = (
  mswServer,
  respond = () => HttpResponse.json(registrationServiceResult)
) => {
  /** @type {Request[]} */
  const requests = []
  mswServer.use(
    http.put(ORS_IDS_URL, ({ request }) => {
      requests.push(request.clone())
      return respond()
    })
  )
  return requests
}

/** @param {Request} request */
const isDryRun = (request) =>
  new URL(request.url).searchParams.get('dryRun') === 'true'

/**
 * Has the stand-in registration service answer every dry run with the new
 * ORS ID it offers, and every request to apply with `respond`, and collects each
 * request to apply.
 *
 * @param {SetupServer} mswServer
 * @param {() => Response | Promise<Response>} [respond]
 */
export const serveApplies = (
  mswServer,
  respond = () => HttpResponse.json(registrationServiceResult)
) => {
  /** @type {Request[]} */
  const applies = []
  mswServer.use(
    http.put(ORS_IDS_URL, ({ request }) => {
      if (isDryRun(request)) {
        return HttpResponse.json(offeredResult)
      }
      applies.push(request.clone())
      return respond()
    })
  )
  return applies
}

/** @param {number} orsId */
const orsIdText = (orsId) => String(orsId).padStart(3, '0')

/**
 * Has the stand-in registration service hold sites by ORS ID and change them
 * by the registration service's own rules: a new ORS ID is one above the
 * highest held once the ones the request changes are left out. A change from an
 * ORS ID no site holds is refused, and so is one to an ORS ID that a site
 * outside the request holds.
 *
 * @param {SetupServer} mswServer
 * @param {Record<string, string>} siteNames - each site's name, by ORS ID
 * @returns {{
 *   sites: () => Record<string, string>
 *   add: (orsId: string, name: string) => void
 *   beforeNextApply: (happen: () => void) => void
 * }}
 */
export const serveRegistrationHolding = (mswServer, siteNames) => {
  let held = new Map(Object.entries(siteNames))
  let happenFirst = () => {}
  mswServer.use(
    http.put(ORS_IDS_URL, async ({ request }) => {
      if (!isDryRun(request)) {
        happenFirst()
        happenFirst = () => {}
      }
      const { pairs: asked } = /** @type {{ pairs: OrsIdPair[] }} */ (
        await request.clone().json()
      )
      const stale = asked.flatMap(({ from }) => (held.has(from) ? [] : [from]))
      if (stale.length > 0) {
        return problemResponse(409, {
          title: 'The ORS IDs cannot be changed',
          errors: stale.map((orsId) => ({
            code: 'stale_ors_id',
            detail: `No ORS holds '${orsId}'.`,
            orsIds: [orsId]
          }))
        })
      }
      const changing = new Set(asked.map(({ from }) => from))
      const kept = new Map([...held].filter(([orsId]) => !changing.has(orsId)))
      const taken = asked.flatMap(({ to }) => (to && kept.has(to) ? [to] : []))
      if (taken.length > 0) {
        return problemResponse(409, {
          title: 'The ORS IDs cannot be changed',
          errors: taken.map((orsId) => ({
            code: 'ors_id_taken',
            detail: `'${orsId}' is held by an ORS that is not in this request.`,
            orsIds: [orsId]
          }))
        })
      }
      const inUse = [...kept.keys(), ...asked.flatMap(({ to }) => to ?? [])]
      /** @type {PairOutcome[]} */
      const made = asked.map(({ from, to }) => {
        const given = to ?? orsIdText(Math.max(0, ...inUse.map(Number)) + 1)
        inUse.push(given)
        return {
          from,
          to: given,
          outcome: to ? 'corrected' : 'generated',
          years: [2027]
        }
      })
      if (!isDryRun(request)) {
        held = new Map([
          ...kept,
          ...made.map(
            ({ from, to }) =>
              /** @type {[string, string]} */ ([to, held.get(from)])
          )
        ])
      }
      return HttpResponse.json({ ...registrationServiceResult, pairs: made })
    })
  )
  return {
    sites: () => Object.fromEntries(held),
    add: (orsId, name) => {
      held.set(orsId, name)
    },
    beforeNextApply: (happen) => {
      happenFirst = happen
    }
  }
}

/**
 * An organisation read repository in which the registration holds these 2026
 * ORS IDs, or one that holds no organisation where there are none.
 *
 * @param {string[] | null} orsIds
 */
const organisationsHolding = (orsIds) =>
  createInMemoryOrganisationReadRepository(
    orsIds === null
      ? []
      : [
          buildReadOrganisation({
            organisationNumber: toOrganisationNumber(ORGANISATION_NUMBER),
            registrations: {
              [toRegistrationNumber(REGISTRATION_NUMBER)]:
                buildReadExporterRegistration({
                  overseasSites: Object.fromEntries(
                    orsIds.map((orsId) => [
                      orsId,
                      {
                        name: `Example site ${orsId}`,
                        address: {
                          line1: '1 Example Street',
                          townOrCity: 'Example Town',
                          country: 'Examplestan'
                        }
                      }
                    ])
                  )
                })
            }
          })
        ]
  )

/**
 * @param {number} status
 * @param {object} problem
 */
export const problemResponse = (status, problem) =>
  HttpResponse.json(problem, {
    status,
    headers: { 'content-type': 'application/problem+json' }
  })

/**
 * A test server that reaches the stand-in registration service, and whose
 * site records the test can read and write directly. `orsIdsOf2026` are the
 * 2026 ORS IDs re-ex holds for the registration.
 *
 * @param {{ factory?: OverseasSiteMatchDecisionsRepositoryFactory, config?: { regAccredApi: RegAccredApiConfig }, orsIdsOf2026?: string[] | null }} [options]
 */
export const createServerWithRecords = async ({
  factory = createInMemoryOverseasSiteMatchDecisionsRepository(),
  config = { regAccredApi },
  orsIdsOf2026 = ['004']
} = {}) => {
  const server = await createTestServer({
    config,
    repositories: {
      overseasSiteMatchDecisionsRepository: factory,
      organisationReadRepository: organisationsHolding(orsIdsOf2026)
    }
  })
  /** @type {OverseasSiteMatchDecisionsRepository} */
  const repository = factory(invalidArg(null))
  return { server, repository }
}

/**
 * @param {string} type
 * @param {object} [attributes]
 * @param {object} [resource] - the resource object's other members
 */
export const correctionDocumentOf = (
  type,
  attributes = {
    organisationNumber: ORGANISATION_NUMBER,
    registrationNumber: REGISTRATION_NUMBER,
    changes
  },
  resource = {}
) => ({ data: { type, attributes, ...resource } })

/**
 * The body of a request the stand-in registration service received.
 *
 * @param {Request} request
 */
export const bodyOf = async (request) =>
  /** @type {{ requestId: string, pairs: unknown[], reason: string }} */ (
    await request.json()
  )
