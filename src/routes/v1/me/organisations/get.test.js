import { createOrganisationBuilders } from '#repositories/organisations/contract/test-data.js'
import { createInMemoryOrganisationsRepository } from '#repositories/organisations/inmemory.js'
import { createInMemorySystemLogsRepository } from '#system-logs/test-support.js'
import { createTestServer } from '#test/create-test-server.js'
import { asUnscopedAdminUser } from '#test/inject-auth.js'
import { createApprovedOrgBuilder } from '#vite/helpers/build-approved-org.js'
import {
  COMPANY_1_ID,
  COMPANY_1_NAME,
  COMPANY_2_ID,
  generateValidTokenWith
} from '#vite/helpers/create-defra-id-test-tokens.js'
import { setupAuthContext } from '#vite/helpers/setup-auth-mocking.js'
import { randomUUID } from 'crypto'
import { StatusCodes } from 'http-status-codes'
import { describe, expect, it } from 'vitest'
import { logger } from '#common/helpers/logging/logger.js'
import { createLaggingStores } from '#common/helpers/lagging-store.js'

const organisationBuilders = createOrganisationBuilders()
const { buildOrganisation } = organisationBuilders
const buildApprovedOrg = createApprovedOrgBuilder(organisationBuilders)

describe('GET /v1/me/organisations', () => {
  setupAuthContext()

  let email
  let token
  beforeEach(() => {
    email = `hello.${randomUUID()}@example.com`
    token = generateValidTokenWith({
      email
    })
  })

  it('returns 403 when credentials lack organisationLinkedRead scope', async () => {
    const server = await createTestServer({
      repositories: {
        organisationAdministrationRepository:
          createInMemoryOrganisationsRepository([])
      }
    })

    const response = await server.inject({
      method: 'GET',
      url: '/v1/me/organisations',
      ...asUnscopedAdminUser()
    })

    expect(response.statusCode).toBe(StatusCodes.FORBIDDEN)
  })

  it('should return current, linked, and unlinked organisations for the user', async () => {
    const organisationsRepositoryFactory =
      createInMemoryOrganisationsRepository([])
    const organisationAdministrationRepository =
      organisationsRepositoryFactory()

    const server = await createTestServer({
      repositories: {
        organisationAdministrationRepository: organisationsRepositoryFactory
      }
    })

    const linkedAt = new Date().toISOString()

    // Linked organisation (has linkedDefraOrganisation matching current relationship from token)
    const linkedOrg = await buildApprovedOrg(
      organisationAdministrationRepository,
      {
        users: [
          {
            fullName: 'Test User',
            email,
            roles: ['initial_user', 'standard_user']
          }
        ],
        linkedDefraOrganisation: {
          orgId: COMPANY_1_ID,
          orgName: COMPANY_1_NAME,
          linkedBy: {
            email,
            id: '550e8400-e29b-41d4-a716-446655440001'
          },
          linkedAt
        }
      }
    )

    // Unlinked organisation (no linkedDefraOrganisation but has user in users array)
    const unlinkedOrg = await buildApprovedOrg(
      organisationAdministrationRepository,
      {
        users: [
          {
            fullName: 'Test User',
            email,
            roles: ['initial_user', 'standard_user']
          }
        ]
      }
    )

    // Organisation without the user (should not appear in response)
    await buildApprovedOrg(organisationAdministrationRepository, {
      users: [
        {
          fullName: 'Other User',
          email: 'other@example.com',
          roles: ['initial_user', 'standard_user']
        }
      ]
    })

    const response = await server.inject({
      method: 'GET',
      url: '/v1/me/organisations',
      headers: {
        Authorization: `Bearer ${token}`
      }
    })

    expect(response.statusCode).toBe(StatusCodes.OK)
    const result = JSON.parse(response.payload)

    expect(result).toEqual({
      organisations: {
        current: {
          id: COMPANY_1_ID,
          name: COMPANY_1_NAME
        },
        linked: {
          id: linkedOrg.id,
          name: COMPANY_1_NAME,
          orgId: Number(linkedOrg.organisationNumber),
          referenceNumber: linkedOrg.id,
          linkedBy: {
            email,
            id: '550e8400-e29b-41d4-a716-446655440001'
          },
          linkedAt
        },
        unlinked: [
          {
            id: unlinkedOrg.id,
            name: unlinkedOrg.companyDetails.name,
            orgId: Number(unlinkedOrg.organisationNumber),
            referenceNumber: unlinkedOrg.id
          }
        ]
      }
    })
  })

  it('should return null for linked when user has no linked organisation', async () => {
    const organisationsRepositoryFactory =
      createInMemoryOrganisationsRepository([])
    const organisationAdministrationRepository =
      organisationsRepositoryFactory()

    const server = await createTestServer({
      repositories: {
        organisationAdministrationRepository: organisationsRepositoryFactory
      }
    })

    // Only unlinked organisations (no linkedDefraOrganisation)
    await buildApprovedOrg(organisationAdministrationRepository, {
      users: [
        {
          fullName: 'Test User',
          email,
          roles: ['initial_user', 'standard_user']
        }
      ]
    })

    await buildApprovedOrg(organisationAdministrationRepository, {
      users: [
        {
          fullName: 'Test User',
          email,
          roles: ['initial_user', 'standard_user']
        }
      ]
    })

    const response = await server.inject({
      method: 'GET',
      url: '/v1/me/organisations',
      headers: {
        Authorization: `Bearer ${token}`
      }
    })

    expect(response.statusCode).toBe(StatusCodes.OK)
    const result = JSON.parse(response.payload)

    expect(result.organisations.current).toEqual({
      id: COMPANY_1_ID,
      name: COMPANY_1_NAME
    })
    expect(result.organisations.linked).toBeNull()
    expect(result.organisations.unlinked).toHaveLength(2)
  })

  it('should return empty unlinked array when user only has linked organisation', async () => {
    const organisationsRepositoryFactory =
      createInMemoryOrganisationsRepository([])
    const organisationAdministrationRepository =
      organisationsRepositoryFactory()

    const server = await createTestServer({
      repositories: {
        organisationAdministrationRepository: organisationsRepositoryFactory
      }
    })

    const linkedAt = new Date().toISOString()

    // Only linked organisation
    await buildApprovedOrg(organisationAdministrationRepository, {
      users: [
        {
          fullName: 'Test User',
          email,
          roles: ['initial_user', 'standard_user']
        }
      ],
      linkedDefraOrganisation: {
        orgId: COMPANY_1_ID,
        orgName: 'Test Company Ltd',
        linkedBy: {
          email,
          id: '550e8400-e29b-41d4-a716-446655440001'
        },
        linkedAt
      }
    })

    const response = await server.inject({
      method: 'GET',
      url: '/v1/me/organisations',
      headers: {
        Authorization: `Bearer ${token}`
      }
    })

    expect(response.statusCode).toBe(StatusCodes.OK)
    const result = JSON.parse(response.payload)

    expect(result.organisations.linked).not.toBeNull()
    expect(result.organisations.unlinked).toEqual([])
  })

  it('should return empty arrays when user has no organisations', async () => {
    const organisationsRepositoryFactory =
      createInMemoryOrganisationsRepository([])

    const server = await createTestServer({
      repositories: {
        organisationAdministrationRepository: organisationsRepositoryFactory
      }
    })

    // No organisations inserted

    const response = await server.inject({
      method: 'GET',
      url: '/v1/me/organisations',
      headers: {
        Authorization: `Bearer ${token}`
      }
    })

    expect(response.statusCode).toBe(StatusCodes.OK)
    const result = JSON.parse(response.payload)

    expect(result.organisations.current).toEqual({
      id: COMPANY_1_ID,
      name: COMPANY_1_NAME
    })
    expect(result.organisations.linked).toBeNull()
    expect(result.organisations.unlinked).toEqual([])
  })

  it('should exclude organisations where user is not an initial user', async () => {
    const organisationsRepositoryFactory =
      createInMemoryOrganisationsRepository([])
    const organisationAdministrationRepository =
      organisationsRepositoryFactory()

    const server = await createTestServer({
      repositories: {
        organisationAdministrationRepository: organisationsRepositoryFactory
      }
    })

    // Organisation where user is initial user (should be included)
    const initialUserOrg = await buildApprovedOrg(
      organisationAdministrationRepository,
      {
        users: [
          {
            fullName: 'Test User',
            email,
            roles: ['initial_user', 'standard_user']
          }
        ]
      }
    )

    // Organisation where user is NOT initial user (should be excluded)
    await buildApprovedOrg(organisationAdministrationRepository, {
      users: [
        {
          fullName: 'Test User',
          email,
          roles: ['standard_user']
        }
      ]
    })

    const response = await server.inject({
      method: 'GET',
      url: '/v1/me/organisations',
      headers: {
        Authorization: `Bearer ${token}`
      }
    })

    expect(response.statusCode).toBe(StatusCodes.OK)
    const result = JSON.parse(response.payload)

    expect(result.organisations.linked).toBeNull()
    expect(result.organisations.unlinked).toHaveLength(1)
    expect(result.organisations.unlinked[0].id).toBe(initialUserOrg.id)
  })

  it('should exclude organisations already linked to other Defra organisations', async () => {
    const organisationsRepositoryFactory =
      createInMemoryOrganisationsRepository([])
    const organisationAdministrationRepository =
      organisationsRepositoryFactory()

    const server = await createTestServer({
      repositories: {
        organisationAdministrationRepository: organisationsRepositoryFactory
      }
    })

    const linkedAt = new Date().toISOString()

    // Organisation already linked to a different Defra organisation
    await buildApprovedOrg(organisationAdministrationRepository, {
      users: [
        {
          fullName: 'Test User',
          email,
          roles: ['initial_user', 'standard_user']
        }
      ],
      linkedDefraOrganisation: {
        orgId: COMPANY_2_ID,
        orgName: 'Different Defra Organisation',
        linkedBy: {
          email: 'someone.else@example.com',
          id: '550e8400-e29b-41d4-a716-446655440002'
        },
        linkedAt
      }
    })

    // Unlinked organisation (control case)
    const unlinkedOrg = await buildApprovedOrg(
      organisationAdministrationRepository,
      {
        users: [
          {
            fullName: 'Test User',
            email,
            roles: ['initial_user', 'standard_user']
          }
        ]
      }
    )

    const response = await server.inject({
      method: 'GET',
      url: '/v1/me/organisations',
      headers: {
        Authorization: `Bearer ${token}`
      }
    })

    expect(response.statusCode).toBe(StatusCodes.OK)
    const result = JSON.parse(response.payload)

    expect(result.organisations.linked).toBeNull()
    expect(result.organisations.unlinked).toHaveLength(1)
    expect(result.organisations.unlinked[0].id).toBe(unlinkedOrg.id)
  })

  it('should exclude organisations that are not approved', async () => {
    const organisationsRepositoryFactory =
      createInMemoryOrganisationsRepository([])
    const organisationAdministrationRepository =
      organisationsRepositoryFactory()

    const server = await createTestServer({
      repositories: {
        organisationAdministrationRepository: organisationsRepositoryFactory
      }
    })

    await buildApprovedOrg(organisationAdministrationRepository, {
      users: [
        {
          fullName: 'Test User',
          email,
          roles: ['initial_user', 'standard_user']
        }
      ]
    })

    await organisationAdministrationRepository.insert(
      buildOrganisation({
        users: [
          {
            fullName: 'Test User',
            email,
            roles: ['initial_user', 'standard_user']
          }
        ]
      })
    )

    const response = await server.inject({
      method: 'GET',
      url: '/v1/me/organisations',
      headers: {
        Authorization: `Bearer ${token}`
      }
    })

    expect(response.statusCode).toBe(StatusCodes.OK)
    const result = JSON.parse(response.payload)

    expect(result.organisations.linked).toBeNull()
    expect(result.organisations.unlinked).toHaveLength(1)
  })

  it('should return 403 when user has no organisation in their token', async () => {
    const organisationsRepositoryFactory =
      createInMemoryOrganisationsRepository([])

    const server = await createTestServer({
      repositories: {
        organisationAdministrationRepository: organisationsRepositoryFactory
      }
    })

    // Generate token without relationships/organisations
    const tokenWithoutOrg = generateValidTokenWith({
      email,
      relationships: undefined,
      currentRelationshipId: undefined
    })

    const response = await server.inject({
      method: 'GET',
      url: '/v1/me/organisations',
      headers: {
        Authorization: `Bearer ${tokenWithoutOrg}`
      }
    })

    expect(response.statusCode).toBe(StatusCodes.FORBIDDEN)
    const result = JSON.parse(response.payload)

    expect(result.message).toContain(
      'User is not associated with any organisation'
    )

    // Verify warning was logged with empty orgInfo array
    expect(server.loggerMocks.warn).toHaveBeenCalledWith({
      message:
        'User token missing organisation information. relationshipsCount: 0, orgInfo: []'
    })
  })

  it('should return 403 and log org IDs when user has relationships but no currentRelationshipId', async () => {
    const organisationsRepositoryFactory =
      createInMemoryOrganisationsRepository([])

    const server = await createTestServer({
      repositories: {
        organisationAdministrationRepository: organisationsRepositoryFactory
      }
    })

    const orgId1 = randomUUID()
    const orgId2 = randomUUID()

    // Generate token with relationships but no currentRelationshipId
    const tokenWithOrgsButNoCurrent = generateValidTokenWith({
      email,
      relationships: [
        `rel-1:${orgId1}:Company One`,
        `rel-2:${orgId2}:Company Two`
      ],
      currentRelationshipId: undefined
    })

    const response = await server.inject({
      method: 'GET',
      url: '/v1/me/organisations',
      headers: {
        Authorization: `Bearer ${tokenWithOrgsButNoCurrent}`
      }
    })

    expect(response.statusCode).toBe(StatusCodes.FORBIDDEN)
    const result = JSON.parse(response.payload)

    expect(result.message).toContain(
      'User is not associated with any organisation'
    )

    // Verify warning was logged with org names
    expect(server.loggerMocks.warn).toHaveBeenCalledWith({
      message:
        'User token missing organisation information. relationshipsCount: 2, orgInfo: [{"defraIdOrgName":"Company One","isCurrent":false},{"defraIdOrgName":"Company Two","isCurrent":false}]'
    })
  })

  it('should return 403 and log org IDs when currentRelationshipId does not match any relationship', async () => {
    const organisationsRepositoryFactory =
      createInMemoryOrganisationsRepository([])

    const server = await createTestServer({
      repositories: {
        organisationAdministrationRepository: organisationsRepositoryFactory
      }
    })

    const orgId1 = randomUUID()
    const orgId2 = randomUUID()
    const invalidRelId = randomUUID()

    // Generate token where currentRelationshipId doesn't match any relationship
    // This simulates a token corruption or misconfiguration scenario
    const tokenWithMismatchedCurrent = generateValidTokenWith({
      email,
      relationships: [
        `rel-1:${orgId1}:Company One`,
        `rel-2:${orgId2}:Company Two`
      ],
      currentRelationshipId: invalidRelId // Doesn't match 'rel-1' or 'rel-2'
    })

    const response = await server.inject({
      method: 'GET',
      url: '/v1/me/organisations',
      headers: {
        Authorization: `Bearer ${tokenWithMismatchedCurrent}`
      }
    })

    expect(response.statusCode).toBe(StatusCodes.FORBIDDEN)
    const result = JSON.parse(response.payload)

    expect(result.message).toContain(
      'User is not associated with any organisation'
    )

    // Verify all relationships have isCurrent: false since currentRelationshipId doesn't match
    expect(server.loggerMocks.warn).toHaveBeenCalledWith({
      message:
        'User token missing organisation information. relationshipsCount: 2, orgInfo: [{"defraIdOrgName":"Company One","isCurrent":false},{"defraIdOrgName":"Company Two","isCurrent":false}]'
    })
  })

  describe('system log auditing', () => {
    it('should persist a system log when the endpoint is called', async () => {
      const laggingStores = createLaggingStores()
      const systemLogsRepositoryFactory =
        createInMemorySystemLogsRepository(laggingStores)
      const systemLogsRepository = systemLogsRepositoryFactory(logger)
      const organisationsRepositoryFactory =
        createInMemoryOrganisationsRepository([], laggingStores)
      const server = await createTestServer({
        laggingStores,
        repositories: {
          organisationAdministrationRepository: organisationsRepositoryFactory,
          systemLogsRepository: systemLogsRepositoryFactory
        }
      })

      const response = await server.inject({
        method: 'GET',
        url: '/v1/me/organisations',
        headers: { Authorization: `Bearer ${token}` }
      })

      expect(response.statusCode).toBe(StatusCodes.OK)

      await laggingStores.timePassesBetweenRequests()
      const { systemLogs } = await systemLogsRepository.find({
        subCategory: 'defra-id-reconciliation',
        limit: 10
      })
      expect(systemLogs).toHaveLength(1)
    })

    it('should persist a token-validation-failed log when the token has no current organisation', async () => {
      const laggingStores = createLaggingStores()
      const systemLogsRepositoryFactory =
        createInMemorySystemLogsRepository(laggingStores)
      const systemLogsRepository = systemLogsRepositoryFactory(logger)
      const organisationsRepositoryFactory =
        createInMemoryOrganisationsRepository([], laggingStores)
      const server = await createTestServer({
        laggingStores,
        repositories: {
          organisationAdministrationRepository: organisationsRepositoryFactory,
          systemLogsRepository: systemLogsRepositoryFactory
        }
      })

      const orgId1 = randomUUID()
      const orgId2 = randomUUID()

      const tokenWithNoCurrentOrg = generateValidTokenWith({
        email,
        relationships: [
          `rel-1:${orgId1}:Company One`,
          `rel-2:${orgId2}:Company Two`
        ],
        currentRelationshipId: undefined
      })

      const response = await server.inject({
        method: 'GET',
        url: '/v1/me/organisations',
        headers: { Authorization: `Bearer ${tokenWithNoCurrentOrg}` }
      })

      expect(response.statusCode).toBe(StatusCodes.FORBIDDEN)

      await laggingStores.timePassesBetweenRequests()
      const { systemLogs } = await systemLogsRepository.find({
        subCategory: 'defra-id-reconciliation',
        limit: 10
      })
      expect(systemLogs).toHaveLength(1)
      expect(systemLogs[0]).toMatchObject({
        event: {
          category: 'identity',
          subCategory: 'defra-id-reconciliation',
          action: 'token-validation-failed'
        },
        context: {
          defraIdRelationships: expect.arrayContaining([
            expect.objectContaining({ defraIdOrgName: 'Company One' }),
            expect.objectContaining({ defraIdOrgName: 'Company Two' })
          ]),
          error: expect.stringContaining('not associated with any organisation')
        }
      })
    })

    it('should still return 403 when the token is malformed and the audit call also throws', async () => {
      const throwingSystemLogsRepository = {
        async insert() {
          throw new Error('DB unavailable')
        },
        async find() {
          return { systemLogs: [], hasMore: false, nextCursor: null }
        },
        async findByOrganisationId() {
          return { systemLogs: [], hasMore: false, nextCursor: null }
        }
      }
      const organisationsRepositoryFactory =
        createInMemoryOrganisationsRepository([])
      const server = await createTestServer({
        repositories: {
          organisationAdministrationRepository: organisationsRepositoryFactory,
          systemLogsRepository: throwingSystemLogsRepository
        }
      })

      const tokenWithNoCurrentOrg = generateValidTokenWith({
        email,
        relationships: undefined,
        currentRelationshipId: undefined
      })

      const response = await server.inject({
        method: 'GET',
        url: '/v1/me/organisations',
        headers: { Authorization: `Bearer ${tokenWithNoCurrentOrg}` }
      })

      expect(response.statusCode).toBe(StatusCodes.FORBIDDEN)
    })

    it('should return 200 even when the audit call throws', async () => {
      const throwingSystemLogsRepository = {
        async insert() {
          throw new Error('DB unavailable')
        },
        async find() {
          return { systemLogs: [], hasMore: false, nextCursor: null }
        },
        async findByOrganisationId() {
          return { systemLogs: [], hasMore: false, nextCursor: null }
        }
      }
      const organisationsRepositoryFactory =
        createInMemoryOrganisationsRepository([])
      const server = await createTestServer({
        repositories: {
          organisationAdministrationRepository: organisationsRepositoryFactory,
          systemLogsRepository: throwingSystemLogsRepository
        }
      })

      const response = await server.inject({
        method: 'GET',
        url: '/v1/me/organisations',
        headers: { Authorization: `Bearer ${token}` }
      })

      expect(response.statusCode).toBe(StatusCodes.OK)
    })
  })
})
