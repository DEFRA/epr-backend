import { StatusCodes } from 'http-status-codes'

import { currentUtcYear, toYear } from '#common/helpers/dates/year.js'
import { JSON_API_MEDIA_TYPE } from '#common/helpers/json-api.js'
import {
  toAccreditationNumber,
  toRegistrationNumber
} from '#domain/organisations/numbers.js'
import { toSummaryLogFileId } from '#domain/summary-logs/ids.js'
import {
  accreditationsByYear,
  buildReadAccreditation,
  buildReadApprovedOrganisation,
  buildReadExporterAccreditation,
  buildReadExporterRegistration,
  buildReadOrganisation,
  buildReadReprocessorRegistration,
  createInMemoryOrganisationReadRepository,
  ACCREDITATION_NUMBER,
  EXPORTER_ACCREDITATION_NUMBER,
  EXPORTER_NUMBER,
  REPROCESSOR_NUMBER
} from '#organisation-read-model/test-support.js'
import { createOrganisationBuilders } from '#repositories/organisations/contract/test-data.js'
import { createInMemoryOrganisationsRepository } from '#repositories/organisations/inmemory.js'
import { createTestServer } from '#test/create-test-server.js'
import { asServiceMaintainer } from '#test/inject-auth.js'
import { createActiveOrgBuilder } from '#vite/helpers/build-active-org.js'
import {
  COMPANY_2_ID,
  defraIdMockAuthTokens,
  generateValidTokenWith
} from '#vite/helpers/create-defra-id-test-tokens.js'
import { entraIdMockAuthTokens } from '#vite/helpers/create-entra-id-test-tokens.js'
import { setupAuthContext } from '#vite/helpers/setup-auth-mocking.js'
import { buildLedgerEvent } from '#waste-balances/repository/ledger-test-helpers.js'

/** @import { OrganisationNumber } from '#domain/organisations/numbers.js' */
/** @import { WasteBalanceLedgerId } from '#waste-balances/repository/ledger-schema.js' */

const YEAR = toYear(2026)
const EARLIER_YEAR = toYear(2025)
const LATER_YEAR = toYear(2027)
const LATER_ACCREDITATION_NUMBER = toAccreditationNumber('A27EX5001180042PL')
const REGISTERED_ONLY_NUMBER = toRegistrationNumber('R26EX5001180099PL')

const organisation = buildReadOrganisation({
  registrations: {
    [EXPORTER_NUMBER]: buildReadExporterRegistration({
      accreditations: accreditationsByYear(
        buildReadExporterAccreditation({
          accreditationNumber: EXPORTER_ACCREDITATION_NUMBER,
          year: YEAR
        }),
        buildReadExporterAccreditation({
          accreditationNumber: LATER_ACCREDITATION_NUMBER,
          year: LATER_YEAR
        })
      )
    }),
    [REGISTERED_ONLY_NUMBER]: buildReadExporterRegistration(),
    [REPROCESSOR_NUMBER]: buildReadReprocessorRegistration({
      accreditations: accreditationsByYear(
        buildReadAccreditation({
          accreditationNumber: ACCREDITATION_NUMBER,
          year: YEAR
        })
      )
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
const accreditedCheck = (registrationNumber, year = YEAR) =>
  `${registration(registrationNumber)}/accreditations/${year}/incomplete-loads`

/**
 * @param {string} registrationNumber
 * @param {number | string} [year]
 */
const registeredOnlyCheck = (registrationNumber, year = YEAR) =>
  `${registration(registrationNumber)}/incomplete-loads/${year}`

/** @type {WasteBalanceLedgerId} */
const accreditedLedgerId = {
  organisationNumber,
  registrationNumber: EXPORTER_NUMBER,
  accreditationNumber: EXPORTER_ACCREDITATION_NUMBER,
  year: YEAR
}

/** @type {WasteBalanceLedgerId} */
const registeredOnlyLedgerId = {
  organisationNumber,
  registrationNumber: REGISTERED_ONLY_NUMBER,
  accreditationNumber: null,
  year: YEAR
}

/** @param {{ headers: Record<string, unknown>, payload: string }} response */
const documentOf = (response) => {
  expect(response.headers['content-type']).toBe(JSON_API_MEDIA_TYPE)
  return JSON.parse(response.payload)
}

describe('GET the incomplete loads check', () => {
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
  })

  /**
   * Records a submission of a summary log to the stream's ledger.
   *
   * @param {WasteBalanceLedgerId} ledgerId
   */
  const submit = (ledgerId) =>
    server.app.ledgerRepository.appendEvents([
      buildLedgerEvent({
        ...ledgerId,
        payload: { summaryLogId: toSummaryLogFileId('log-1'), creditTotal: 0 }
      })
    ])

  /**
   * @param {string} url
   * @param {Record<string, string>} [headers]
   */
  const get = (url, headers = {}) =>
    server.inject({ method: 'GET', url, headers, ...asServiceMaintainer() })

  describe('for an accreditation', () => {
    it('is available, with a records link, when the accreditation held in the year has a submitted log', async () => {
      await submit(accreditedLedgerId)

      const response = await get(accreditedCheck(EXPORTER_NUMBER))

      expect(response.statusCode).toBe(StatusCodes.OK)
      expect(documentOf(response)).toEqual({
        data: {
          type: 'incompleteLoads',
          id: `${organisationNumber}/${EXPORTER_NUMBER}/accreditations/${YEAR}`,
          links: {
            self: accreditedCheck(EXPORTER_NUMBER),
            records: `${accreditedCheck(EXPORTER_NUMBER)}/records.csv`
          },
          attributes: { status: 'available' }
        },
        links: { self: accreditedCheck(EXPORTER_NUMBER) }
      })
    })

    it("has no submitted summary log when only another accreditation's stream of the year has one", async () => {
      await submit({
        ...accreditedLedgerId,
        accreditationNumber: LATER_ACCREDITATION_NUMBER
      })

      const response = await get(accreditedCheck(EXPORTER_NUMBER))

      expect(documentOf(response).data).toEqual({
        type: 'incompleteLoads',
        id: `${organisationNumber}/${EXPORTER_NUMBER}/accreditations/${YEAR}`,
        links: { self: accreditedCheck(EXPORTER_NUMBER) },
        attributes: { status: 'noSubmittedSummaryLog' }
      })
    })

    it('has no accreditation for a slot the registration holds nothing in, under an id of its own', async () => {
      await submit(registeredOnlyLedgerId)

      const response = await get(accreditedCheck(REGISTERED_ONLY_NUMBER))

      expect(response.statusCode).toBe(StatusCodes.OK)
      expect(documentOf(response).data).toEqual({
        type: 'incompleteLoads',
        id: `${organisationNumber}/${REGISTERED_ONLY_NUMBER}/accreditations/${YEAR}`,
        links: { self: accreditedCheck(REGISTERED_ONLY_NUMBER) },
        attributes: { status: 'noAccreditation' }
      })
    })
  })

  describe('for a registered-only stream', () => {
    it('is available, with a records link, when the stream has a submitted log', async () => {
      await submit(registeredOnlyLedgerId)

      const response = await get(registeredOnlyCheck(REGISTERED_ONLY_NUMBER))

      expect(response.statusCode).toBe(StatusCodes.OK)
      expect(documentOf(response)).toEqual({
        data: {
          type: 'incompleteLoads',
          id: `${organisationNumber}/${REGISTERED_ONLY_NUMBER}/${YEAR}`,
          links: {
            self: registeredOnlyCheck(REGISTERED_ONLY_NUMBER),
            records: `${registeredOnlyCheck(REGISTERED_ONLY_NUMBER)}/records.csv`
          },
          attributes: { status: 'available' }
        },
        links: { self: registeredOnlyCheck(REGISTERED_ONLY_NUMBER) }
      })
    })

    it("has no submitted summary log when only the registration's accredited stream has one", async () => {
      await submit(accreditedLedgerId)

      const response = await get(registeredOnlyCheck(EXPORTER_NUMBER))

      expect(documentOf(response).data).toEqual({
        type: 'incompleteLoads',
        id: `${organisationNumber}/${EXPORTER_NUMBER}/${YEAR}`,
        links: { self: registeredOnlyCheck(EXPORTER_NUMBER) },
        attributes: { status: 'noSubmittedSummaryLog' }
      })
    })
  })

  it.each([
    [
      'an accreditation',
      'no later template exists',
      accreditedCheck(EXPORTER_NUMBER, LATER_YEAR),
      {
        ...accreditedLedgerId,
        accreditationNumber: LATER_ACCREDITATION_NUMBER,
        year: LATER_YEAR
      }
    ],
    [
      'a registered-only stream',
      'no later template exists',
      registeredOnlyCheck(REGISTERED_ONLY_NUMBER, LATER_YEAR),
      { ...registeredOnlyLedgerId, year: LATER_YEAR }
    ],
    [
      'an accreditation',
      'the later template does not link years',
      accreditedCheck(EXPORTER_NUMBER, EARLIER_YEAR),
      { ...accreditedLedgerId, year: EARLIER_YEAR }
    ]
  ])(
    "is not linkable for %s's year when %s, even with a submitted log",
    async (_stream, _why, url, ledgerId) => {
      await submit(ledgerId)

      const response = await get(url)

      expect(response.statusCode).toBe(StatusCodes.OK)
      expect(documentOf(response).data).toEqual(
        expect.objectContaining({
          links: { self: url },
          attributes: { status: 'notLinkable' }
        })
      )
    }
  )

  it.each([
    ['an accreditation', accreditedCheck(REPROCESSOR_NUMBER)],
    ['a registered-only stream', registeredOnlyCheck(REPROCESSOR_NUMBER)]
  ])(
    "is not an exporter for a reprocessor's %s, even with a submitted log",
    async (_stream, url) => {
      await submit({
        organisationNumber,
        registrationNumber: REPROCESSOR_NUMBER,
        accreditationNumber: ACCREDITATION_NUMBER,
        year: YEAR
      })
      await submit({
        organisationNumber,
        registrationNumber: REPROCESSOR_NUMBER,
        accreditationNumber: null,
        year: YEAR
      })

      const response = await get(url)

      expect(documentOf(response).data).toEqual(
        expect.objectContaining({
          links: { self: url },
          attributes: { status: 'notAnExporter' }
        })
      )
    }
  )

  it.each([
    [
      'organisation',
      `/organisations/999999/registrations/${EXPORTER_NUMBER}/accreditations/${YEAR}/incomplete-loads`
    ],
    ['registration', accreditedCheck('R26EX9999999999PL')],
    ['registration', registeredOnlyCheck('R26EX9999999999PL')]
  ])('is not found for an unknown %s', async (_what, url) => {
    const response = await get(url)

    expect(response.statusCode).toBe(StatusCodes.NOT_FOUND)
    expect(documentOf(response)).toEqual({
      errors: [expect.objectContaining({ status: '404', code: 'not-found' })]
    })
  })

  it.each([
    ['a year that is not a year', accreditedCheck(EXPORTER_NUMBER, 'abc')],
    ['a year that is not a year', registeredOnlyCheck(EXPORTER_NUMBER, 'abc')],
    ['a malformed registration number', accreditedCheck('not-a-number')]
  ])('refuses a path with %s', async (_what, url) => {
    const response = await get(url)

    expect(response.statusCode).toBe(StatusCodes.BAD_REQUEST)
    expect(documentOf(response)).toEqual({
      errors: [expect.objectContaining({ status: '400', code: 'invalid-path' })]
    })
  })

  it.each([
    ['an inclusion it does not support', 'include=registration', 'include'],
    ['a parameter it does not know', 'foo=1', 'foo']
  ])('refuses %s', async (_what, query, parameter) => {
    const response = await get(`${accreditedCheck(EXPORTER_NUMBER)}?${query}`)

    expect(response.statusCode).toBe(StatusCodes.BAD_REQUEST)
    expect(documentOf(response)).toEqual({
      errors: [
        expect.objectContaining({
          status: '400',
          code: 'unsupported-parameter',
          source: { parameter }
        })
      ]
    })
  })

  it('refuses a client that does not accept JSON:API', async () => {
    const response = await get(accreditedCheck(EXPORTER_NUMBER), {
      accept: 'application/json'
    })

    expect(response.statusCode).toBe(StatusCodes.NOT_ACCEPTABLE)
    expect(documentOf(response)).toEqual({
      errors: [expect.objectContaining({ code: 'not-acceptable' })]
    })
  })
})

/**
 * Who may check, over real tokens: injected credentials can't show which
 * scopes a caller earns.
 */
describe('GET the incomplete loads check access control', () => {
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
    const checkOf = ({ organisationNumber }) =>
      `/organisations/${organisationNumber}/registrations/REG${organisationNumber}/accreditations/${currentUtcYear()}/incomplete-loads`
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
    own = checkOf(ownOrganisation)
    other = checkOf(otherOrganisation)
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

  it.each([
    [
      'an operator checking their own organisation',
      defraIdMockAuthTokens.validToken
    ],
    ['a regulator standard user', entraIdMockAuthTokens.regulatorToken],
    ['a service maintainer', entraIdMockAuthTokens.validToken]
  ])('answers %s', async (_who, token) => {
    const response = await getWithToken(token)

    expect(response.statusCode).toBe(StatusCodes.OK)
  })

  it('refuses an operator checking another organisation', async () => {
    const response = await getWithToken(defraIdMockAuthTokens.validToken, other)

    expect(response.statusCode).toBe(StatusCodes.FORBIDDEN)
  })

  it('refuses an operator linked to no organisation in the service', async () => {
    const response = await getWithToken(
      generateValidTokenWith({
        currentRelationshipId: 'org-relationship-id',
        relationships: ['org-relationship-id:company-002:another-company-name']
      })
    )

    expect(response.statusCode).toBe(StatusCodes.FORBIDDEN)
  })

  it('refuses a caller who is not authenticated', async () => {
    const response = await server.inject({ method: 'GET', url: own })

    expect(response.statusCode).toBe(StatusCodes.UNAUTHORIZED)
  })
})
