import { StatusCodes } from 'http-status-codes'
import { http, HttpResponse } from 'msw'

import { createOverseasSitesRepository } from '#overseas-sites/repository/mongodb.js'
import {
  REPROCESSOR_NUMBER,
  createOrganisationReadRepository,
  reprocessor
} from '#organisation-read-model/test-support.js'
import { createOrganisationBuilders } from '#repositories/organisations/contract/test-data.js'
import { createTestServer } from '#test/create-test-server.js'
import { asServiceMaintainer } from '#test/inject-auth.js'
import { it } from '#vite/fixtures/organisation-read-mongo.js'
import { setupAuthContext } from '#vite/helpers/setup-auth-mocking.js'

/** @import { MongoClient } from 'mongodb' */

const { buildOrganisation } = createOrganisationBuilders()

const regAccredApi = {
  baseUrl: 'https://reg-accred.test',
  clientId: 'epr-ReEx-Client',
  sharedSecret: 'secret'
}

/**
 * The organisation read model over MongoDB, with 2027 accreditations from
 * Reg Accred.
 *
 * @param {MongoClient} mongoClient
 */
const readRepositoryWithRegAccred = async (mongoClient) => {
  const database = mongoClient.db('epr-backend')
  return createOrganisationReadRepository(database, { regAccredApi })({
    overseasSitesRepository: (await createOverseasSitesRepository(database))(),
    logger: { warn: () => {} }
  })
}

describe('GET /organisations/{organisationNumber} while Reg Accred is down', () => {
  const mswServer = setupAuthContext().getServer()

  /** @type {Awaited<ReturnType<typeof createTestServer>> | undefined} */
  let server

  /** @type {URL[]} */
  let requested

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-03-10') })
    requested = []
    mswServer.use(
      http.get(`${regAccredApi.baseUrl}/v1/accreditations`, ({ request }) => {
        requested.push(new URL(request.url))
        return new HttpResponse(null, {
          status: StatusCodes.SERVICE_UNAVAILABLE
        })
      })
    )
  })

  afterEach(async () => {
    vi.useRealTimers()
    await server?.stop()
    server = undefined
  })

  /**
   * Stores an organisation with an approved registration and serves it
   * through the read model's MongoDB and Reg Accred adapter.
   *
   * @param {import('#vite/fixtures/organisation-read-mongo.js').MongoFixtures} fixtures
   */
  const serveStoredOrganisation = async ({
    organisationReadRepositoryWith,
    mongoClient
  }) => {
    const stored = buildOrganisation({ registrations: [reprocessor()] })
    await organisationReadRepositoryWith({ organisations: [stored] })
    const repository = await readRepositoryWithRegAccred(mongoClient)
    server = await createTestServer({
      repositories: { organisationReadRepository: () => repository }
    })
    return stored
  }

  /** @param {string} url */
  const get = (url) =>
    /** @type {NonNullable<typeof server>} */ (server).inject({
      method: 'GET',
      url,
      ...asServiceMaintainer()
    })

  it('serves 2026 without asking Reg Accred', async ({
    organisationReadRepositoryWith,
    mongoClient
  }) => {
    const stored = await serveStoredOrganisation({
      organisationReadRepositoryWith,
      mongoClient
    })

    const response = await get(
      `/organisations/${stored.organisationNumber}?year=2026`
    )

    expect(response.statusCode).toBe(StatusCodes.OK)
    expect(Object.keys(JSON.parse(response.payload).registrations)).toEqual([
      REPROCESSOR_NUMBER
    ])
    expect(requested).toStrictEqual([])
  })

  it('fails without a year, which asks Reg Accred for 2027', async ({
    organisationReadRepositoryWith,
    mongoClient
  }) => {
    const stored = await serveStoredOrganisation({
      organisationReadRepositoryWith,
      mongoClient
    })

    const response = await get(`/organisations/${stored.organisationNumber}`)

    expect(response.statusCode).toBeGreaterThanOrEqual(
      StatusCodes.INTERNAL_SERVER_ERROR
    )
    expect(requested).toHaveLength(1)
  })
})
