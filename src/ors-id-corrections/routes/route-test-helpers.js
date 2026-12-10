import { http, HttpResponse } from 'msw'

import { createTestServer } from '#test/create-test-server.js'
import { invalidArg } from '#test/type-helpers.js'
import { createInMemoryOrsIdCorrectionsRepository } from '../repository/inmemory.js'

/** @import { SetupServer } from 'msw/node' */
/** @import { RegAccredApiConfig } from '#common/helpers/reg-accred-api.js' */
/** @import { OrsIdCorrectionsRepository, OrsIdCorrectionsRepositoryFactory } from '../repository/port.js' */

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
    newOrsId: '004'
  },
  {
    copy: { year: 2027, applicationReference: 'APP-0001', siteId: 9 },
    newOrsId: null
  }
]

/** What RA-867's draft says the registration service answers with. */
export const registrationServiceResult = {
  dryRun: false,
  changed: true,
  registrationNumber: REGISTRATION_NUMBER,
  sites: [
    { siteRef: '7', previousOrsId: '002', orsId: '004', outcome: 'corrected' },
    { siteRef: '9', previousOrsId: '004', orsId: '011', outcome: 'generated' }
  ],
  applications: [{ applicationReference: 'APP-0001', year: 2027 }]
}

/** What the registration service says became of each site, as the module holds it. */
export const appliedSites = [
  { siteId: 7, previousOrsId: '002', orsId: '004', outcome: 'corrected' },
  { siteId: 9, previousOrsId: '004', orsId: '011', outcome: 'generated' }
]

/**
 * Has the stand-in registration service answer every ORS ID call with
 * `respond`, and collects each request it receives.
 *
 * @param {SetupServer} mswServer
 * @param {() => Response} [respond]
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

const REGISTRATION_URL = `${regAccredApi.baseUrl}/v1/organisations/:organisationNumber/registrations/:registrationNumber`

/**
 * The ORS ID each changed site has before the changes, by siteId.
 *
 * @type {Record<number, string>}
 */
export const orsIdsBefore = { 7: '002', 9: '004' }

/** The changes, as a correction records them. */
export const recordedChanges = changes.map((change) => ({
  ...change,
  previousOrsId: orsIdsBefore[change.copy.siteId]
}))

/**
 * The registration as the stand-in registration service holds it, with its
 * sites at the ORS IDs given.
 *
 * @param {Record<number, string | null>} orsIds - each site's ORS ID, by siteId
 */
export const registrationHolding = (orsIds) => ({
  organisationNumber: Number(ORGANISATION_NUMBER),
  registrationNumber: REGISTRATION_NUMBER,
  applications: [
    {
      year: 2027,
      applicationReference: 'APP-0001',
      applicationStatus: 'submitted',
      overseasSites: Object.entries(orsIds).map(([siteId, orsId]) => ({
        siteId: Number(siteId),
        orsId,
        siteName: `Site ${siteId}`,
        selected: true
      }))
    }
  ]
})

/**
 * Has the stand-in registration service answer every read of the
 * registration with `respond`, and counts the reads.
 *
 * @param {SetupServer} mswServer
 * @param {() => Response} [respond]
 */
export const serveRegistration = (
  mswServer,
  respond = () => HttpResponse.json(registrationHolding(orsIdsBefore))
) => {
  const reads = { count: 0 }
  mswServer.use(
    http.get(REGISTRATION_URL, () => {
      reads.count += 1
      return respond()
    })
  )
  return reads
}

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
 * corrections the test can read and write directly.
 *
 * @param {{ factory?: OrsIdCorrectionsRepositoryFactory, config?: { regAccredApi: RegAccredApiConfig } }} [options]
 */
export const createServerWithCorrections = async ({
  factory = createInMemoryOrsIdCorrectionsRepository(),
  config = { regAccredApi }
} = {}) => {
  const server = await createTestServer({
    config,
    repositories: { orsIdCorrectionsRepository: factory }
  })
  /** @type {OrsIdCorrectionsRepository} */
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
