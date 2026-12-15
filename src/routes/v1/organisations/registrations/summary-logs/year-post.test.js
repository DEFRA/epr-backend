import Boom from '@hapi/boom'
import {
  createInMemoryOrganisationReadRepository,
  buildReadOrganisationWithNumbersOf,
  reprocessor
} from '#organisation-read-model/test-support.js'
import { randomUUID } from 'node:crypto'
import { StatusCodes } from 'http-status-codes'
import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  afterEach,
  onTestFinished,
  vi
} from 'vitest'

import { config } from '#root/config.js'

import { createInMemoryUploadsRepository } from '#adapters/repositories/uploads/inmemory.js'
import { createInMemorySummaryLogsRepository } from '#summary-logs/test-support.js'
import { createInMemoryOrganisationsRepository } from '#repositories/organisations/inmemory.js'
import { createOrganisationBuilders } from '#repositories/organisations/contract/test-data.js'
import { createTestServer } from '#test/create-test-server.js'
import { createMockLogger } from '#test/mock-logger.js'
import { asOperator } from '#test/inject-auth.js'
import { partialMock } from '#test/type-helpers.js'
import { toOrganisationNumber } from '#domain/organisations/numbers.js'
import { nextYear, toYear } from '#common/helpers/dates/year.js'
import { createActiveOrgBuilder } from '#vite/helpers/build-active-org.js'
import {
  COMPANY_2_ID,
  generateValidTokenWith
} from '#vite/helpers/create-defra-id-test-tokens.js'
import { setupAuthContext } from '#vite/helpers/setup-auth-mocking.js'
import { keepTheClockIn2026 } from './clock-test-helpers.js'

const organisationBuilders = createOrganisationBuilders()
const { buildOrganisation } = organisationBuilders
const buildActiveOrg = createActiveOrgBuilder(organisationBuilders)

/** @import { Organisation } from '#domain/organisations/model.js' */
/** @import { TokenOverrides } from '#vite/helpers/create-defra-id-test-tokens.js' */

const mockLogger = createMockLogger()

const YEAR = toYear(2026)

/**
 * @param {Organisation} organisation
 * @param {number | string} year
 */
const buildUrl = (organisation, year) =>
  `/organisations/${organisation.organisationNumber}/registrations/${organisation.registrations[0].registrationNumber}/summary-logs/${year}`

describe('POST /organisations/{organisationNumber}/registrations/{registrationNumber}/summary-logs/{year}', () => {
  setupAuthContext()

  let server
  let uploadsRepository

  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe('an active registration only the read model holds', () => {
    beforeAll(() => {
      vi.useFakeTimers({
        toFake: ['Date'],
        now: new Date(`${YEAR}-06-01T12:00:00.000Z`)
      })
    })

    afterAll(() => {
      vi.useRealTimers()
    })

    /** @type {Organisation} */
    const organisation = partialMock(
      buildOrganisation({ registrations: [reprocessor()] })
    )

    beforeAll(async () => {
      uploadsRepository = createInMemoryUploadsRepository()

      server = await createTestServer({
        repositories: {
          summaryLogsRepository: () =>
            createInMemorySummaryLogsRepository()(mockLogger),
          organisationReadRepository: createInMemoryOrganisationReadRepository([
            buildReadOrganisationWithNumbersOf(organisation)
          ]),
          uploadsRepository
        }
      })

      await server.initialize()
    })

    afterAll(async () => {
      await server.stop()
    })

    it('returns 201 for a year the registration is active in', async () => {
      const response = await server.inject({
        method: 'POST',
        url: buildUrl(organisation, YEAR),
        ...asOperator(),
        payload: { redirectUrl: 'https://frontend.test/redirect' }
      })

      expect(response.statusCode).toBe(StatusCodes.CREATED)
    })

    it('returns 404 for a registration the read model does not hold', async () => {
      const response = await server.inject({
        method: 'POST',
        url: `/organisations/${organisation.organisationNumber}/registrations/R26ER5001189999PL/summary-logs/${YEAR}`,
        ...asOperator(),
        payload: { redirectUrl: 'https://frontend.test/redirect' }
      })

      expect(response.statusCode).toBe(StatusCodes.NOT_FOUND)
    })

    it('re-throws Boom errors from the uploads repository', async () => {
      vi.spyOn(uploadsRepository, 'initiateSummaryLogUpload').mockRejectedValue(
        Boom.badGateway('CDP Uploader is down')
      )

      const response = await server.inject({
        method: 'POST',
        url: buildUrl(organisation, YEAR),
        ...asOperator(),
        payload: { redirectUrl: 'https://frontend.test/redirect' }
      })

      expect(response.statusCode).toBe(StatusCodes.BAD_GATEWAY)
    })

    it('wraps non-Boom errors from the uploads repository in a 500', async () => {
      vi.spyOn(uploadsRepository, 'initiateSummaryLogUpload').mockRejectedValue(
        new Error('Network failure')
      )

      const response = await server.inject({
        method: 'POST',
        url: buildUrl(organisation, YEAR),
        ...asOperator(),
        payload: { redirectUrl: 'https://frontend.test/redirect' }
      })

      expect(response.statusCode).toBe(StatusCodes.INTERNAL_SERVER_ERROR)
    })

    it('returns 422 for a year before the registration was approved', async () => {
      const response = await server.inject({
        method: 'POST',
        url: buildUrl(organisation, toYear(YEAR - 1)),
        ...asOperator(),
        payload: { redirectUrl: 'https://frontend.test/redirect' }
      })

      expect(response.statusCode).toBe(StatusCodes.UNPROCESSABLE_ENTITY)
    })

    it('returns 201 for next year once it is open', async () => {
      config.set('openNextYear', true)
      onTestFinished(() => config.reset('openNextYear'))

      const response = await server.inject({
        method: 'POST',
        url: buildUrl(organisation, nextYear(YEAR)),
        ...asOperator(),
        payload: { redirectUrl: 'https://frontend.test/redirect' }
      })

      expect(response.statusCode).toBe(StatusCodes.CREATED)
    })

    it('returns 422 for a non-numeric year', async () => {
      const response = await server.inject({
        method: 'POST',
        url: buildUrl(organisation, 'not-a-year'),
        ...asOperator(),
        payload: { redirectUrl: 'https://frontend.test/redirect' }
      })

      expect(response.statusCode).toBe(StatusCodes.UNPROCESSABLE_ENTITY)
    })

    it('returns 422 when redirectUrl is missing', async () => {
      const response = await server.inject({
        method: 'POST',
        url: buildUrl(organisation, YEAR),
        ...asOperator(),
        payload: {}
      })

      expect(response.statusCode).toBe(StatusCodes.UNPROCESSABLE_ENTITY)
    })
  })

  describe('an operator signed in with Defra ID', () => {
    keepTheClockIn2026()

    const ONE_HOUR_IN_SECONDS = 3600

    /**
     * A token issued on the pinned clock: one built when the file loads would
     * not be valid yet, or no longer valid, at the pinned time.
     *
     * @param {TokenOverrides} [claims]
     */
    const tokenIssuedNow = (claims = {}) => {
      const issuedAt = Math.floor(Date.now() / 1000)
      return generateValidTokenWith({
        iat: issuedAt,
        nbf: issuedAt,
        exp: issuedAt + ONE_HOUR_IN_SECONDS,
        ...claims
      })
    }

    /** @type {Organisation} */
    let linkedOrganisation
    /** @type {Organisation} */
    let otherOrganisation

    beforeAll(async () => {
      const organisationsRepositoryFactory =
        createInMemoryOrganisationsRepository([])
      const repository = organisationsRepositoryFactory()
      linkedOrganisation = await buildActiveOrg(repository)
      otherOrganisation = await buildActiveOrg(repository, {
        linkedDefraOrganisation: {
          orgId: COMPANY_2_ID,
          orgName: 'Company 2 Name',
          linkedBy: {
            email: 'someone.else@example.com',
            id: '550e8400-e29b-41d4-a716-446655440002'
          },
          linkedAt: new Date().toISOString()
        }
      })

      server = await createTestServer({
        repositories: {
          summaryLogsRepository: () =>
            createInMemorySummaryLogsRepository()(mockLogger),
          organisationAdministrationRepository: organisationsRepositoryFactory,
          organisationReadRepository: createInMemoryOrganisationReadRepository(
            [linkedOrganisation, otherOrganisation].map(
              buildReadOrganisationWithNumbersOf
            )
          ),
          uploadsRepository: createInMemoryUploadsRepository()
        }
      })

      await server.initialize()
    })

    afterAll(async () => {
      await server.stop()
    })

    /**
     * @param {Organisation} organisation
     * @param {string} [token]
     */
    const uploadTo = (organisation, token = tokenIssuedNow()) =>
      server.inject({
        method: 'POST',
        url: buildUrl(organisation, YEAR),
        headers: {
          Authorization: `Bearer ${token}`
        },
        payload: { redirectUrl: 'https://frontend.test/redirect' }
      })

    it('returns 201 for the organisation the operator is linked to', async () => {
      const response = await uploadTo(linkedOrganisation)

      expect(response.statusCode).toBe(StatusCodes.CREATED)
    })

    it('returns 403 for an active organisation linked to someone else', async () => {
      const response = await uploadTo(otherOrganisation)

      expect(response.statusCode).toBe(StatusCodes.FORBIDDEN)
      expect(JSON.parse(response.payload).message).toBe('Insufficient scope')
    })

    it('returns 403 when the operator signed in for a Defra organisation linked to no organisation', async () => {
      const relationshipId = randomUUID()
      const token = tokenIssuedNow({
        currentRelationshipId: relationshipId,
        relationships: [`${relationshipId}:${randomUUID()}:Unlinked Ltd`]
      })

      const response = await uploadTo(linkedOrganisation, token)

      expect(response.statusCode).toBe(StatusCodes.FORBIDDEN)
      expect(JSON.parse(response.payload).message).toBe('Insufficient scope')
    })

    it('returns 403, not 404, for an organisation number that does not exist', async () => {
      const response = await uploadTo({
        ...linkedOrganisation,
        organisationNumber: toOrganisationNumber('999999')
      })

      expect(response.statusCode).toBe(StatusCodes.FORBIDDEN)
      expect(JSON.parse(response.payload).message).toBe('Insufficient scope')
    })
  })
})
