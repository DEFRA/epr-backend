import { http, HttpResponse } from 'msw'

import { createTestServer } from '#test/create-test-server.js'
import { invalidArg } from '#test/type-helpers.js'
import { createInMemoryOverseasSiteMatchDecisionsRepository } from '../repository/inmemory.js'

/** @import { SetupServer } from 'msw/node' */
/** @import { RegAccredApiConfig } from '#common/helpers/reg-accred-api.js' */
/** @import { OverseasSiteMatchDecisionsRepository, OverseasSiteMatchDecisionsRepositoryFactory } from '../repository/port.js' */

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

/** The pairs that make the changes. */
export const pairs = [
  { from: '002', to: '004' },
  { from: '004', to: null }
]

/** What RA-867 says the registration service answers with. */
export const registrationServiceResult = {
  requestId: '6f1c2b9e-3d4a-4e5f-8a7b-9c0d1e2f3a4b',
  dryRun: false,
  changed: true,
  registrationNumber: REGISTRATION_NUMBER,
  pairs: [
    { from: '002', to: '004', outcome: 'corrected', years: [2027] },
    { from: '004', to: '011', outcome: 'generated', years: [2027] }
  ],
  released: [],
  warnings: [],
  applications: [{ applicationReference: 'APP-0001', year: 2027 }]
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
 * site records the test can read and write directly.
 *
 * @param {{ factory?: OverseasSiteMatchDecisionsRepositoryFactory, config?: { regAccredApi: RegAccredApiConfig } }} [options]
 */
export const createServerWithRecords = async ({
  factory = createInMemoryOverseasSiteMatchDecisionsRepository(),
  config = { regAccredApi }
} = {}) => {
  const server = await createTestServer({
    config,
    repositories: { overseasSiteMatchDecisionsRepository: factory }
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
