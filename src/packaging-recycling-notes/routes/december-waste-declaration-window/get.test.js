import { StatusCodes } from 'http-status-codes'

import { toYear } from '#common/helpers/dates/year.js'
import { JSON_API_MEDIA_TYPE } from '#common/helpers/json-api.js'
import {
  toAccreditationNumber,
  toRegistrationNumber
} from '#domain/organisations/numbers.js'
import {
  accreditationsByYear,
  approvedStatusFrom,
  buildReadAccreditation,
  buildReadApprovedOrganisation,
  buildReadOrganisation,
  buildReadReprocessorRegistration,
  createInMemoryOrganisationReadRepository
} from '#organisation-read-model/test-support.js'
import { createOrganisationBuilders } from '#repositories/organisations/contract/test-data.js'
import { createInMemoryOrganisationsRepository } from '#repositories/organisations/inmemory.js'
import { createTestServer } from '#test/create-test-server.js'
import { asServiceMaintainer } from '#test/inject-auth.js'
import { createActiveOrgBuilder } from '#vite/helpers/build-active-org.js'
import {
  COMPANY_2_ID,
  defraIdMockAuthTokens
} from '#vite/helpers/create-defra-id-test-tokens.js'
import { setupAuthContext } from '#vite/helpers/setup-auth-mocking.js'

/** @import { OrganisationNumber } from '#domain/organisations/numbers.js' */
/** @import { AccreditationStatus, Status } from '#organisation-read-model/index.js' */

const YEAR = toYear(2026)

const REGISTERED_ONLY_NUMBER = toRegistrationNumber('R26ER5001180099PL')
const ACCREDITED_NUMBER = toRegistrationNumber('R26ER5001180041PL')
const SUSPENDED_NUMBER = toRegistrationNumber('R26ER5001180042PL')
const CANCELLED_NUMBER = toRegistrationNumber('R26ER5001180043PL')

/**
 * @param {'suspended' | 'cancelled'} status
 * @returns {Status<AccreditationStatus>}
 */
const approvedThen = (status) => ({
  current: status,
  lastUpdatedAt: '2026-09-01T00:00:00.000Z',
  timeline: [
    { status: 'approved', at: '2026-07-01T00:00:00.000Z' },
    { status, at: '2026-09-01T00:00:00.000Z' }
  ]
})

/** @param {Status<AccreditationStatus>} status */
const accreditedIn2026 = (status) =>
  buildReadReprocessorRegistration({
    accreditations: accreditationsByYear(
      buildReadAccreditation({
        accreditationNumber: toAccreditationNumber('A26ER5001180114PL'),
        year: YEAR,
        status
      })
    )
  })

const organisation = buildReadOrganisation({
  registrations: {
    [REGISTERED_ONLY_NUMBER]: buildReadReprocessorRegistration(),
    [ACCREDITED_NUMBER]: accreditedIn2026(approvedStatusFrom('2026-07-01')),
    [SUSPENDED_NUMBER]: accreditedIn2026(approvedThen('suspended')),
    [CANCELLED_NUMBER]: accreditedIn2026(approvedThen('cancelled'))
  }
})
const { organisationNumber } = organisation

/**
 * @param {string} registrationNumber
 * @param {number | string} [year]
 */
const decemberWindow = (registrationNumber, year = YEAR) =>
  `/organisations/${organisationNumber}/registrations/${registrationNumber}/accreditations/${year}/packaging-recycling-notes/december-waste-declaration-window`

/** @param {{ headers: Record<string, unknown>, payload: string }} response */
const documentOf = (response) => {
  expect(response.headers['content-type']).toBe(JSON_API_MEDIA_TYPE)
  return JSON.parse(response.payload)
}

describe('GET a December waste declaration window', () => {
  setupAuthContext()

  /** @type {Awaited<ReturnType<typeof createTestServer>>} */
  let server

  beforeEach(async () => {
    server = await createTestServer({
      repositories: {
        organisationReadRepository: createInMemoryOrganisationReadRepository([
          organisation
        ])
      }
    })
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2027-01-20T12:00:00.000Z'))
  })

  afterEach(async () => {
    vi.useRealTimers()
    await server.stop()
  })

  /** @param {string} requestedAt */
  const requestOn = (requestedAt) => vi.setSystemTime(new Date(requestedAt))

  /** @param {string} url */
  const get = (url) =>
    server.inject({ method: 'GET', url, ...asServiceMaintainer() })

  it('serves an open window with its first and last days', async () => {
    const url = decemberWindow(ACCREDITED_NUMBER)

    const response = await get(url)

    expect(response.statusCode).toBe(StatusCodes.OK)
    expect(documentOf(response)).toEqual({
      data: {
        type: 'decemberWasteDeclarationWindows',
        id: `${organisationNumber}/${ACCREDITED_NUMBER}/2026`,
        attributes: {
          status: 'open',
          period: {
            from: '2026-12-01',
            to: '2027-01-31',
            closesAt: '2027-01-31T23:30:00.000Z'
          }
        },
        relationships: {
          accreditation: {
            data: {
              type: 'accreditations',
              id: `${organisationNumber}/${ACCREDITED_NUMBER}/2026`
            }
          }
        },
        links: { self: url }
      },
      links: { self: url }
    })
  })

  it('serves a closed window, not started, before 1 December 2026', async () => {
    requestOn('2026-11-30T23:59:00.000Z')

    const response = await get(decemberWindow(ACCREDITED_NUMBER))

    expect(documentOf(response).data.attributes).toEqual({
      status: 'closed',
      reason: 'notStarted',
      period: {
        from: '2026-12-01',
        to: '2027-01-31',
        closesAt: '2027-01-31T23:30:00.000Z'
      }
    })
  })

  it('serves a closed window, deadline passed, from 23:30 on 31 January 2027', async () => {
    requestOn('2027-01-31T23:30:00.000Z')

    const response = await get(decemberWindow(ACCREDITED_NUMBER))

    expect(documentOf(response).data.attributes).toEqual({
      status: 'closed',
      reason: 'deadlinePassed',
      period: {
        from: '2026-12-01',
        to: '2027-01-31',
        closesAt: '2027-01-31T23:30:00.000Z'
      }
    })
  })

  it('serves the window of a suspended accreditation', async () => {
    const response = await get(decemberWindow(SUSPENDED_NUMBER))

    expect(response.statusCode).toBe(StatusCodes.OK)
    expect(documentOf(response).data.attributes).toEqual({
      status: 'open',
      period: {
        from: '2026-12-01',
        to: '2027-01-31',
        closesAt: '2027-01-31T23:30:00.000Z'
      }
    })
  })

  it('is not found once the accreditation is cancelled', async () => {
    const response = await get(decemberWindow(CANCELLED_NUMBER))

    expect(response.statusCode).toBe(StatusCodes.NOT_FOUND)
    expect(documentOf(response).errors).toEqual([
      expect.objectContaining({ status: '404' })
    ])
  })

  it('is not found for a year the registration holds no accreditation for', async () => {
    const response = await get(decemberWindow(REGISTERED_ONLY_NUMBER))

    expect(response.statusCode).toBe(StatusCodes.NOT_FOUND)
  })

  it('is never stored by a cache', async () => {
    const response = await get(decemberWindow(ACCREDITED_NUMBER))

    expect(response.headers['cache-control']).toContain('no-store')
  })

  it('refuses a query parameter', async () => {
    const response = await get(
      `${decemberWindow(ACCREDITED_NUMBER)}?include=accreditation`
    )

    expect(response.statusCode).toBe(StatusCodes.BAD_REQUEST)
    expect(documentOf(response)).toEqual({
      errors: [
        expect.objectContaining({
          code: 'unsupported-parameter',
          source: { parameter: 'include' }
        })
      ]
    })
  })
})

/**
 * Who may read a window, over real tokens: injected credentials can't show
 * which scopes a caller earns.
 */
describe('GET a December waste declaration window access control', () => {
  setupAuthContext()

  const buildActiveOrg = createActiveOrgBuilder(createOrganisationBuilders())

  /** @type {Awaited<ReturnType<typeof createTestServer>>} */
  let server
  /** @type {string} */
  let own
  /** @type {string} */
  let other

  beforeAll(async () => {
    const organisationsRepositoryFactory =
      createInMemoryOrganisationsRepository([])
    const repository = organisationsRepositoryFactory()
    /** @param {{ organisationNumber: OrganisationNumber }} org */
    const windowOf = ({ organisationNumber }) =>
      `/organisations/${organisationNumber}/registrations/REG${organisationNumber}/accreditations/${YEAR}/packaging-recycling-notes/december-waste-declaration-window`
    const ownOrganisation = await buildActiveOrg(repository)
    const otherOrganisation = await buildActiveOrg(repository, {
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
    own = windowOf(ownOrganisation)
    other = windowOf(otherOrganisation)
    server = await createTestServer({
      repositories: {
        organisationAdministrationRepository: organisationsRepositoryFactory,
        organisationReadRepository: createInMemoryOrganisationReadRepository(
          [ownOrganisation, otherOrganisation].map(({ organisationNumber }) =>
            buildReadApprovedOrganisation({
              organisationNumber,
              year: YEAR
            })
          )
        )
      }
    })
  })

  afterAll(async () => {
    await server.stop()
  })

  /**
   * @param {string} token
   * @param {string} [url]
   */
  const getWithToken = (token, url = own) =>
    server.inject({
      method: 'GET',
      url,
      headers: { Authorization: `Bearer ${token}` }
    })

  it('answers an operator reading their own organisation', async () => {
    const response = await getWithToken(defraIdMockAuthTokens.validToken)

    expect(response.statusCode).toBe(StatusCodes.OK)
  })

  it('refuses an operator reading another organisation', async () => {
    const response = await getWithToken(defraIdMockAuthTokens.validToken, other)

    expect(response.statusCode).toBe(StatusCodes.FORBIDDEN)
  })

  it('refuses a caller who is not authenticated', async () => {
    const response = await server.inject({ method: 'GET', url: own })

    expect(response.statusCode).toBe(StatusCodes.UNAUTHORIZED)
  })
})
