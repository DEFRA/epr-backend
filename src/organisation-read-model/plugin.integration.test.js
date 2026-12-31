import { randomUUID } from 'node:crypto'
import { ObjectId } from 'mongodb'
import { http, HttpResponse } from 'msw'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { toYear } from '#common/helpers/dates/year.js'
import { createOrganisationBuilders } from '#repositories/organisations/contract/test-data.js'
import { toStoredOrganisation } from '#repositories/organisations/helpers.js'
import { startMongoServer } from '#vite/fixtures/mongo-server.js'
import { setupAuthContext } from '#vite/helpers/setup-auth-mocking.js'
import {
  REPROCESSOR_NUMBER,
  findOrganisation,
  reprocessor
} from './repository/contract/organisation-read-test-helpers.js'
import {
  buildExternalAccreditationFor,
  buildExternalAccreditationPayload
} from '#organisation-read-model/domain/test-data.js'
import { toRegistrationNumber } from '#domain/organisations/numbers.js'
import { EXTERNAL_ACCREDITATIONS_COLLECTION_NAME } from './external-accreditations/collection.js'

/** @import { ServerApp, StartedServer } from '#common/hapi-types.js' */
/** @import { Organisation as StoredOrganisation } from '#domain/organisations/model.js' */
/** @import { RunningMongo } from '#vite/fixtures/mongo-server.js' */

vi.mock(
  '#adapters/sqs-command-executor/sqs-command-executor.plugin.js',
  async () => import('#adapters/sqs-command-executor/mock.plugin.js')
)
vi.mock(
  '#plugins/dlq-admin.js',
  async () => import('#plugins/dlq-admin.mock.plugin.js')
)

const REG_ACCRED_BASE_URL = 'https://reg-accred.test'
const REG_ACCRED_ACCREDITATION_NUMBER = 'A27ER5000560001AL'

const { buildOrganisation } = createOrganisationBuilders()

/**
 * Starts the production server over `mongo`, with `env` stubbed.
 *
 * @param {RunningMongo} mongo
 * @param {Record<string, string>} env
 * @returns {Promise<StartedServer>}
 */
const startProductionServer = async (mongo, env) => {
  vi.stubEnv('MONGO_URI', mongo.uri)
  vi.stubEnv('MONGO_DATABASE', `epr-backend-test-${randomUUID()}`)
  for (const [name, value] of Object.entries(env)) {
    vi.stubEnv(name, value)
  }

  const { createServer } = await import('#server/server.js')
  const server = /** @type {StartedServer} */ (
    /** @type {unknown} */ (await createServer())
  )
  await server.initialize()
  return server
}

/**
 * @param {StartedServer} server
 * @param {RunningMongo} mongo
 */
const stopProductionServer = async (server, mongo) => {
  await server.db.dropDatabase()
  await server.stop()
  await mongo.stop()
  vi.unstubAllEnvs()
  vi.useRealTimers()
}

/**
 * @param {StartedServer} server
 * @param {StoredOrganisation} stored
 */
const insertOrganisation = async (server, stored) => {
  const { id, ...document } = toStoredOrganisation(stored)
  await server.db
    .collection('epr-organisations')
    .insertOne({ _id: ObjectId.createFromHexString(id), ...document })
}

describe('the production server loading external accreditations from Reg Accred', () => {
  const { getServer } = setupAuthContext()

  /** @type {RunningMongo} */
  let mongo
  /** @type {StartedServer} */
  let server

  beforeAll(async () => {
    mongo = await startMongoServer()
    server = await startProductionServer(mongo, {
      EXTERNAL_ACCREDITATION_SOURCE: 'REG_ACCRED',
      REG_ACCRED_API_BASE_URL: REG_ACCRED_BASE_URL,
      REG_ACCRED_API_SHARED_SECRET: 'secret'
    })
  })

  afterAll(() => stopProductionServer(server, mongo))

  it('reads the 2027 accreditation from Reg Accred', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-03-10') })
    /** @type {URL[]} */
    const requested = []
    getServer().use(
      http.get(`${REG_ACCRED_BASE_URL}/v1/accreditations`, ({ request }) => {
        const url = new URL(request.url)
        requested.push(url)
        return HttpResponse.json({
          pageNumber: 1,
          limit: 20,
          totalItems: 1,
          items: [
            {
              organisationNumber: Number(
                url.searchParams.get('organisationNumber')
              ),
              registrationNumber: REPROCESSOR_NUMBER,
              accreditationNumber: REG_ACCRED_ACCREDITATION_NUMBER,
              accreditationYear: 2027,
              material: 'Paper',
              wasteProcessingType: 'reprocessor',
              statusHistory: [
                {
                  status: 'approved',
                  recordedAt: '2026-11-19T09:48:05.144Z'
                }
              ],
              statusTimeline: [
                { status: 'approved', effectiveFromDate: '2027-01-01' }
              ],
              tonnageBand: 'up_to_500'
            }
          ]
        })
      })
    )
    const stored = buildOrganisation({ registrations: [reprocessor()] })
    await insertOrganisation(server, /** @type {StoredOrganisation} */ (stored))

    const organisation = await findOrganisation(
      /** @type {ServerApp} */ (server.app).organisationReadRepository,
      stored.organisationNumber
    )

    expect(
      organisation.registrations[REPROCESSOR_NUMBER]?.accreditations[
        toYear(2027)
      ]?.accreditationNumber
    ).toBe(REG_ACCRED_ACCREDITATION_NUMBER)
    expect(requested).toHaveLength(1)
  })
})

describe('the production server with dev endpoints on', () => {
  setupAuthContext()

  /** @type {RunningMongo} */
  let mongo
  /** @type {StartedServer} */
  let server

  beforeAll(async () => {
    mongo = await startMongoServer()
    server = await startProductionServer(mongo, {
      FEATURE_FLAG_DEV_ENDPOINTS: 'true',
      EXTERNAL_ACCREDITATION_SOURCE: 'MONGO_STUB_COLLECTION'
    })
  })

  afterAll(() => stopProductionServer(server, mongo))

  it('serves the 2027 accreditation stored through the dev route', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-03-10') })
    const stored = buildOrganisation({ registrations: [reprocessor()] })
    await insertOrganisation(server, /** @type {StoredOrganisation} */ (stored))
    const { year, payload } = buildExternalAccreditationPayload({
      organisationNumber: stored.organisationNumber
    })

    const response = await server.inject({
      method: 'PUT',
      url: `/v1/dev/external-accreditations/${REPROCESSOR_NUMBER}/${year}`,
      payload
    })

    expect(response.statusCode).toBe(200)
    const organisation = await findOrganisation(
      /** @type {ServerApp} */ (server.app).organisationReadRepository,
      stored.organisationNumber
    )
    expect(
      organisation.registrations[REPROCESSOR_NUMBER]?.accreditations[
        toYear(2027)
      ]?.accreditationNumber
    ).toBe(payload.accreditationNumber)
  })
})

describe.each([
  {
    openNextYear: 'false',
    accreditationsIn2026: [],
    yearsOfStandingIn2026: ['2026']
  },
  {
    openNextYear: 'true',
    accreditationsIn2026: ['2027'],
    yearsOfStandingIn2026: ['2026', '2027']
  }
])(
  'the production server with OPEN_NEXT_YEAR=$openNextYear',
  ({ openNextYear, accreditationsIn2026, yearsOfStandingIn2026 }) => {
    setupAuthContext()

    /** @type {StartedServer} */
    let server
    /** @type {StoredOrganisation} */
    let stored

    beforeAll(async () => {
      server = await startProductionServer({
        OPEN_NEXT_YEAR: openNextYear,
        EXTERNAL_ACCREDITATION_SOURCE: 'MONGO_STUB_COLLECTION'
      })
      stored = /** @type {StoredOrganisation} */ (
        buildOrganisation({
          registrations: [reprocessor()]
        })
      )
      await insertOrganisation(server, stored)
      await server.db
        .collection(EXTERNAL_ACCREDITATIONS_COLLECTION_NAME)
        .insertOne(
          buildExternalAccreditationFor(stored, {
            registrationNumber: toRegistrationNumber(REPROCESSOR_NUMBER)
          })
        )
    })

    afterAll(() => stopProductionServer(server))

    const readRegistration = async () => {
      const organisation = await findOrganisation(
        /** @type {ServerApp} */ (server.app).organisationReadRepository,
        stored.organisationNumber
      )
      return organisation.registrations[REPROCESSOR_NUMBER]
    }

    it('serves 2027 during 2026 only where next year is open', async () => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-31') })

      const { accreditations, standingByDate } = await readRegistration()

      expect(Object.keys(accreditations)).toStrictEqual(accreditationsIn2026)
      expect(Object.keys(standingByDate)).toStrictEqual(yearsOfStandingIn2026)
    })

    it('serves 2027 once it starts, without a restart', async () => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-01') })

      const { accreditations } = await readRegistration()

      expect(Object.keys(accreditations)).toStrictEqual(['2027'])
    })
  }
)
