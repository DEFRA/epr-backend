import { StatusCodes } from 'http-status-codes'

import { currentUtcYear, toYear } from '#common/helpers/dates/year.js'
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
const APPROVED_IN_2027_NUMBER = toRegistrationNumber('R27ER5001180044PL')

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
    [CANCELLED_NUMBER]: accreditedIn2026(approvedThen('cancelled')),
    [APPROVED_IN_2027_NUMBER]: buildReadReprocessorRegistration({
      status: approvedStatusFrom('2027-01-10')
    })
  }
})
const { organisationNumber } = organisation

/** @param {string} registrationNumber */
const registration = (registrationNumber) =>
  `/organisations/${organisationNumber}/registrations/${registrationNumber}`

/**
 * @param {string} registrationNumber
 * @param {number | string} [year]
 */
const registeredOnlyWindow = (registrationNumber, year = YEAR) =>
  `${registration(registrationNumber)}/summary-log-upload-windows/${year}`

/**
 * @param {string} registrationNumber
 * @param {number | string} [year]
 */
const accreditedWindow = (registrationNumber, year = YEAR) =>
  `${registration(registrationNumber)}/accreditations/${year}/summary-log-upload-window`

/** @param {{ headers: Record<string, unknown>, payload: string }} response */
const documentOf = (response) => {
  expect(response.headers['content-type']).toBe(JSON_API_MEDIA_TYPE)
  return JSON.parse(response.payload)
}

describe('GET a summary log upload window', () => {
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
    vi.setSystemTime(new Date('2027-01-10T09:00:00.000Z'))
  })

  afterEach(async () => {
    vi.useRealTimers()
    await server.stop()
  })

  /** @param {string} requestedAt */
  const requestOn = (requestedAt) => vi.setSystemTime(new Date(requestedAt))

  /**
   * @param {string} url
   * @param {Record<string, string>} [headers]
   */
  const get = (url, headers = {}) =>
    server.inject({ method: 'GET', url, headers, ...asServiceMaintainer() })

  it('serves an open registered-only window with its last day', async () => {
    const url = registeredOnlyWindow(REGISTERED_ONLY_NUMBER)

    const response = await get(url)

    expect(response.statusCode).toBe(StatusCodes.OK)
    expect(documentOf(response)).toEqual({
      data: {
        type: 'summaryLogUploadWindows',
        id: `${organisationNumber}/${REGISTERED_ONLY_NUMBER}/2026`,
        attributes: { status: 'open', period: { to: '2027-03-20' } },
        relationships: {
          registration: {
            data: {
              type: 'registrations',
              id: `${organisationNumber}/${REGISTERED_ONLY_NUMBER}`
            }
          }
        },
        links: { self: url }
      },
      links: { self: url }
    })
  })

  it('serves an open accredited window with its last day', async () => {
    const url = accreditedWindow(ACCREDITED_NUMBER)

    const response = await get(url)

    expect(response.statusCode).toBe(StatusCodes.OK)
    expect(documentOf(response)).toEqual({
      data: {
        type: 'summaryLogUploadWindows',
        id: `${organisationNumber}/${ACCREDITED_NUMBER}/accreditations/2026`,
        attributes: { status: 'open', period: { to: '2027-02-27' } },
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

  it('serves a closed accredited window the day after its last correction day', async () => {
    requestOn('2027-02-28T00:00:00.000Z')

    const response = await get(accreditedWindow(ACCREDITED_NUMBER))

    expect(documentOf(response).data.attributes).toEqual({
      status: 'closed',
      reason: 'deadlinePassed',
      period: { to: '2027-02-27' }
    })
  })

  it('serves an open registered-only window while the accredited one for the same registration is closed', async () => {
    requestOn('2027-03-01T09:00:00.000Z')

    const accredited = await get(accreditedWindow(ACCREDITED_NUMBER))
    const registeredOnly = await get(registeredOnlyWindow(ACCREDITED_NUMBER))

    expect(documentOf(accredited).data.attributes.status).toBe('closed')
    expect(documentOf(registeredOnly).data.attributes.status).toBe('open')
  })

  it('serves a closed registered-only window the day after its last correction day', async () => {
    requestOn('2027-03-21T00:00:00.000Z')

    const response = await get(registeredOnlyWindow(REGISTERED_ONLY_NUMBER))

    expect(documentOf(response).data.attributes).toEqual({
      status: 'closed',
      reason: 'deadlinePassed',
      period: { to: '2027-03-20' }
    })
  })

  it('is never stored by a cache', async () => {
    const response = await get(registeredOnlyWindow(REGISTERED_ONLY_NUMBER))

    expect(response.headers['cache-control']).toContain('no-store')
  })

  it.each([
    ['suspended', SUSPENDED_NUMBER],
    ['cancelled', CANCELLED_NUMBER]
  ])(
    'serves an open window for an accreditation %s during the year, as uploads still correct it',
    async (_status, registrationNumber) => {
      const response = await get(accreditedWindow(registrationNumber))

      expect(response.statusCode).toBe(StatusCodes.OK)
      expect(documentOf(response).data.attributes).toEqual({
        status: 'open',
        period: { to: '2027-02-27' }
      })
    }
  )

  it('is not found for an open year with no summary log templates', async () => {
    requestOn('2028-01-10T09:00:00.000Z')

    const response = await get(
      registeredOnlyWindow(REGISTERED_ONLY_NUMBER, 2028)
    )

    expect(response.statusCode).toBe(StatusCodes.NOT_FOUND)
    expect(documentOf(response)).toEqual({
      errors: [
        expect.objectContaining({
          status: '404',
          code: 'not-found',
          title: 'There are no summary log templates for 2028'
        })
      ]
    })
  })

  it.each([
    [
      'an accredited window for a year the registration holds no accreditation in',
      accreditedWindow(REGISTERED_ONLY_NUMBER)
    ],
    [
      'a registered-only window for a year the registration was not approved in',
      registeredOnlyWindow(APPROVED_IN_2027_NUMBER)
    ],
    [
      'a year after the latest open year',
      registeredOnlyWindow(REGISTERED_ONLY_NUMBER, 2028)
    ],
    [
      'an organisation it does not know',
      `/organisations/999999/registrations/${REGISTERED_ONLY_NUMBER}/summary-log-upload-windows/2026`
    ],
    [
      'a registration the organisation does not hold',
      registeredOnlyWindow('R26ER9999999999PL')
    ]
  ])('is not found for %s', async (_what, url) => {
    const response = await get(url)

    expect(response.statusCode).toBe(StatusCodes.NOT_FOUND)
    expect(documentOf(response)).toEqual({
      errors: [expect.objectContaining({ status: '404', code: 'not-found' })]
    })
  })

  it.each([
    [
      'a registered-only year that is not a year',
      registeredOnlyWindow(ACCREDITED_NUMBER, 'abc'),
      '"year" must be a number'
    ],
    [
      'an accredited year that is not a year',
      accreditedWindow(ACCREDITED_NUMBER, 'abc'),
      '"year" must be a number'
    ],
    [
      'a malformed registration number',
      accreditedWindow('not-a-number'),
      '"registrationNumber" with value "not-a-number" fails to match the required pattern: /^[A-Z0-9]+$/'
    ]
  ])('refuses a path with %s', async (_what, url, detail) => {
    const response = await get(url)

    expect(response.statusCode).toBe(StatusCodes.BAD_REQUEST)
    expect(documentOf(response)).toEqual({
      errors: [
        {
          status: '400',
          code: 'invalid-path',
          title: 'The path does not name a registration and a year',
          detail
        }
      ]
    })
  })

  it('refuses a query parameter', async () => {
    const response = await get(
      `${registeredOnlyWindow(REGISTERED_ONLY_NUMBER)}?include=registration`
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
describe('GET a summary log upload window access control', () => {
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
      `/organisations/${organisationNumber}/registrations/REG${organisationNumber}/summary-log-upload-windows/${currentUtcYear()}`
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
              year: currentUtcYear()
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
