import { createLaggingStores } from '#common/helpers/lagging-store.js'
import { StatusCodes } from 'http-status-codes'
import { createInMemoryOrganisationsRepository } from '#repositories/organisations/inmemory.js'
import {
  buildRegistration,
  createOrganisationBuilders
} from '#repositories/organisations/contract/test-data.js'
import { createTestServer } from '#test/create-test-server.js'
import { setupAuthContext } from '#vite/helpers/setup-auth-mocking.js'
import { testInvalidTokenScenarios } from '#vite/helpers/test-invalid-token-scenarios.js'
import {
  testOperatorAndServiceMaintainerCanAccess,
  testRegulatorCanRead
} from '#vite/helpers/test-invalid-roles-scenarios.js'
import { entraIdMockAuthTokens } from '#vite/helpers/create-entra-id-test-tokens.js'
import { createActiveOrgBuilder } from '#vite/helpers/build-active-org.js'

const organisationBuilders = createOrganisationBuilders()
const { buildOrganisation } = organisationBuilders
const buildActiveOrg = createActiveOrgBuilder(organisationBuilders)

/** @import { Organisation } from '#domain/organisations/model.js' */

const { validToken } = entraIdMockAuthTokens

describe('GET /v1/organisations/{id}', () => {
  setupAuthContext()
  let server
  let organisationsRepositoryFactory
  let organisationAdministrationRepository

  beforeEach(async () => {
    const laggingStores = createLaggingStores()
    organisationsRepositoryFactory = createInMemoryOrganisationsRepository(
      [],
      laggingStores
    )
    organisationAdministrationRepository = organisationsRepositoryFactory()

    server = await createTestServer({
      laggingStores,
      repositories: {
        organisationAdministrationRepository: organisationsRepositoryFactory
      }
    })
  })

  describe('happy path', () => {
    it('returns 200 and the organisation when found', async () => {
      const org1 = buildOrganisation()
      const org2 = buildOrganisation()

      await organisationAdministrationRepository.insert(org1)
      await organisationAdministrationRepository.insert(org2)
      await server.laggingStores.settled()

      const response = await server.inject({
        method: 'GET',
        url: `/v1/organisations/${org1.id}`,
        headers: {
          Authorization: `Bearer ${validToken}`
        }
      })

      expect(response.statusCode).toBe(StatusCodes.OK)
      const result = JSON.parse(response.payload)
      expect(result.id).toBe(org1.id)
      expect(result.orgId).toBe(Number(org1.organisationNumber))
    })

    it('returns the organisation found by its organisation number', async () => {
      const org1 = buildOrganisation()
      const org2 = buildOrganisation()

      await organisationAdministrationRepository.insert(org1)
      await organisationAdministrationRepository.insert(org2)
      await server.laggingStores.settled()

      const response = await server.inject({
        method: 'GET',
        url: `/v1/organisations/${org2.organisationNumber}`,
        headers: {
          Authorization: `Bearer ${validToken}`
        }
      })

      expect(response.statusCode).toBe(StatusCodes.OK)
      expect(JSON.parse(response.payload).id).toBe(org2.id)
    })

    it('includes Cache-Control header in successful response', async () => {
      const org = buildOrganisation()
      await organisationAdministrationRepository.insert(org)
      await server.laggingStores.settled()

      const response = await server.inject({
        method: 'GET',
        url: `/v1/organisations/${org.id}`,
        headers: {
          Authorization: `Bearer ${validToken}`
        }
      })

      expect(response.headers['cache-control']).toBe(
        'no-cache, no-store, must-revalidate'
      )
    })

    it('does not return validTo on a registration stored before PAE-1904, without a migration', async () => {
      const registration = buildRegistration({
        reprocessingType: 'input',
        registrationNumber: 'REG123456',
        validFrom: '2024-01-01',
        // Stored by an application that predates PAE-1904: registrations no
        // longer write validTo, but old documents may still carry it.
        validTo: '2026-12-31',
        statusHistory: [{ status: 'approved', updatedAt: '2024-01-01' }]
      })
      const org = /** @type {Organisation} */ (
        buildOrganisation({ registrations: [registration] })
      )
      const legacyRepositoryFactory = createInMemoryOrganisationsRepository([
        org
      ])
      const legacyServer = await createTestServer({
        repositories: {
          organisationAdministrationRepository: legacyRepositoryFactory
        }
      })

      const response = await legacyServer.inject({
        method: 'GET',
        url: `/v1/organisations/${org.id}`,
        headers: { Authorization: `Bearer ${validToken}` }
      })

      expect(response.statusCode).toBe(StatusCodes.OK)
      const result = JSON.parse(response.payload)
      const returnedRegistration = result.registrations.find(
        (reg) => reg.id === registration.id
      )
      expect(returnedRegistration).not.toHaveProperty('validTo')
    })
  })

  describe('not found cases', () => {
    it('returns 404 for orgId that does not exist', async () => {
      const response = await server.inject({
        method: 'GET',
        url: '/v1/organisations/999999',
        headers: {
          Authorization: `Bearer ${validToken}`
        }
      })

      expect(response.statusCode).toBe(StatusCodes.NOT_FOUND)
    })

    it('returns 404 for a key that is neither a database id nor an organisation number', async () => {
      const response = await server.inject({
        method: 'GET',
        url: '/v1/organisations/not-a-key',
        headers: {
          Authorization: `Bearer ${validToken}`
        }
      })

      expect(response.statusCode).toBe(StatusCodes.NOT_FOUND)
    })

    it('returns 404 when orgId is missing (whitespace-only path segment)', async () => {
      const response = await server.inject({
        method: 'GET',
        url: '/v1/organisations/%20%20%20',
        headers: {
          Authorization: `Bearer ${validToken}`
        }
      })

      expect(response.statusCode).toBe(StatusCodes.NOT_FOUND)
    })

    it('includes Cache-Control header in error response', async () => {
      const response = await server.inject({
        method: 'GET',
        url: '/v1/organisations/999999',
        headers: {
          Authorization: `Bearer ${validToken}`
        }
      })

      expect(response.statusCode).toBe(StatusCodes.NOT_FOUND)
      expect(response.headers['cache-control']).toBe(
        'no-cache, no-store, must-revalidate'
      )
    })
  })

  testInvalidTokenScenarios({
    server: () => server,
    makeRequest: async () => {
      const org1 = buildOrganisation()
      await organisationAdministrationRepository.insert(org1)
      await server.laggingStores.settled()
      return {
        method: 'GET',
        url: `/v1/organisations/${org1.id}`
      }
    }
  })

  testOperatorAndServiceMaintainerCanAccess({
    server: () => server,
    makeRequest: async () => {
      const org1 = await buildActiveOrg(organisationAdministrationRepository)
      return {
        method: 'GET',
        url: `/v1/organisations/${org1.id}`
      }
    }
  })

  testRegulatorCanRead({
    server: () => server,
    makeRequest: async () => {
      const org1 = await buildActiveOrg(organisationAdministrationRepository)
      return {
        method: 'GET',
        url: `/v1/organisations/${org1.id}`
      }
    }
  })

  describe('basic-auth strategy', () => {
    const validCredentials = Buffer.from('basic-auth-user:changeme').toString(
      'base64'
    )

    describe('when basic-auth credentials are configured', () => {
      let basicAuthServer
      let basicAuthRepository

      beforeEach(async () => {
        const laggingStores = createLaggingStores()
        const factory = createInMemoryOrganisationsRepository([], laggingStores)
        basicAuthRepository = factory()

        basicAuthServer = await createTestServer({
          laggingStores,
          config: {
            basicAuth: {
              username: 'basic-auth-user',
              password: 'changeme'
            }
          },
          repositories: { organisationAdministrationRepository: factory }
        })
      })

      it('returns 200 with valid Basic Auth credentials', async () => {
        const org = buildOrganisation()
        await basicAuthRepository.insert(org)
        await basicAuthServer.laggingStores.settled()

        const response = await basicAuthServer.inject({
          method: 'GET',
          url: `/v1/organisations/${org.id}`,
          headers: { Authorization: `Basic ${validCredentials}` }
        })

        expect(response.statusCode).toBe(StatusCodes.OK)
      })

      it('returns 401 with wrong Basic Auth credentials', async () => {
        const org = buildOrganisation()
        await basicAuthRepository.insert(org)
        await basicAuthServer.laggingStores.settled()

        const response = await basicAuthServer.inject({
          method: 'GET',
          url: `/v1/organisations/${org.id}`,
          headers: {
            Authorization: `Basic ${Buffer.from('invalid:invalid').toString('base64')}`
          }
        })

        expect(response.statusCode).toBe(StatusCodes.UNAUTHORIZED)
        expect(JSON.parse(response.payload).message).toBe(
          'Missing authentication'
        )
      })
    })
  })
})
