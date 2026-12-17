import { createLaggingStores } from '#common/helpers/lagging-store.js'
import { StatusCodes } from 'http-status-codes'

import {
  LOGGING_EVENT_ACTIONS,
  LOGGING_EVENT_CATEGORIES
} from '#common/enums/index.js'
import { toYear } from '#common/helpers/dates/year.js'
import { JSON_API_MEDIA_TYPE } from '#common/helpers/json-api.js'
import {
  toAccreditationNumber,
  toRegistrationNumber
} from '#domain/organisations/numbers.js'
import { toSummaryLogFileId } from '#summary-logs/domain/ids.js'
import { PROCESSING_TYPES } from '#summary-logs/domain/meta-fields.js'
import {
  accreditationsByYear,
  buildReadAccreditation,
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
  defraIdMockAuthTokens
} from '#vite/helpers/create-defra-id-test-tokens.js'
import { entraIdMockAuthTokens } from '#vite/helpers/create-entra-id-test-tokens.js'
import { setupAuthContext } from '#vite/helpers/setup-auth-mocking.js'
import {
  buildLedgerEvent,
  seedLedgerEvents
} from '#waste-balances/repository/ledger-test-helpers.js'
import { WASTE_RECORD_TYPE } from '#waste-records/index.js'
import {
  buildSummaryLogRowStateEntry,
  createInMemorySummaryLogRowStatesRepository,
  seedSummaryLogRowStates
} from '#waste-records/test-support.js'
import {
  ACCREDITED_HEADER,
  REGISTERED_ONLY_HEADER
} from './records-test-helpers.js'

/** @import { OrganisationNumber } from '#domain/organisations/numbers.js' */
/** @import { WasteBalanceLedgerId } from '#waste-balances/repository/ledger-schema.js' */
/** @import { LaggingStores } from '#common/helpers/lagging-store.js' */
/** @import { WasteBalanceLedgerRepository } from '#waste-balances/repository/ledger-port.js' */
/** @import { SummaryLogRowStatesRepository } from '#waste-records/repository/port.js' */

const YEAR = toYear(2026)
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
const accreditedRecords = (registrationNumber, year = YEAR) =>
  `${registration(registrationNumber)}/accreditations/${year}/incomplete-loads/records.csv`

/**
 * @param {string} registrationNumber
 * @param {number | string} [year]
 */
const registeredOnlyRecords = (registrationNumber, year = YEAR) =>
  `${registration(registrationNumber)}/incomplete-loads/${year}/records.csv`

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

const SUMMARY_LOG_ID = toSummaryLogFileId('log-1')

/**
 * Records a submission of a summary log, with no rows, to a stream's ledger.
 *
 * @param {{ app: { ledgerRepository: WasteBalanceLedgerRepository }, laggingStores: LaggingStores }} server
 * @param {WasteBalanceLedgerId} ledgerId
 */
const submitTo = (server, ledgerId) =>
  seedLedgerEvents(server.app.ledgerRepository, server.laggingStores, [
    buildLedgerEvent({
      ...ledgerId,
      payload: { summaryLogId: SUMMARY_LOG_ID, creditTotal: 0 }
    })
  ])

/**
 * Records a submission of a summary log holding one load with nothing filled
 * in, so nothing completes it.
 *
 * @param {{ app: { ledgerRepository: WasteBalanceLedgerRepository }, laggingStores: LaggingStores }} server
 * @param {SummaryLogRowStatesRepository} rowStates
 * @param {WasteBalanceLedgerId} ledgerId
 */
const submitIncompleteLoadTo = async (server, rowStates, ledgerId) => {
  await seedSummaryLogRowStates(
    rowStates,
    server.laggingStores,
    ledgerId,
    [
      buildSummaryLogRowStateEntry({
        rowId: '1001',
        wasteRecordType: WASTE_RECORD_TYPE.EXPORTED,
        processingType: ledgerId.accreditationNumber
          ? PROCESSING_TYPES.EXPORTER
          : PROCESSING_TYPES.EXPORTER_REGISTERED_ONLY,
        data: {}
      })
    ],
    SUMMARY_LOG_ID
  )
  await submitTo(server, ledgerId)
}

describe('GET the incomplete loads records', () => {
  setupAuthContext()

  /** @type {Awaited<ReturnType<typeof createTestServer>>} */
  let server
  /** @type {SummaryLogRowStatesRepository} */
  let rowStates

  beforeEach(async () => {
    const laggingStores = createLaggingStores()
    rowStates = createInMemorySummaryLogRowStatesRepository(
      undefined,
      laggingStores
    )()
    server = await createTestServer({
      laggingStores,
      repositories: {
        organisationReadRepository: createInMemoryOrganisationReadRepository([
          organisation
        ]),
        summaryLogRowStatesRepository: rowStates
      }
    })
  })

  /** @param {WasteBalanceLedgerId} ledgerId */
  const submit = (ledgerId) => submitTo(server, ledgerId)

  /** @param {WasteBalanceLedgerId} ledgerId */
  const submitIncompleteLoad = (ledgerId) =>
    submitIncompleteLoadTo(server, rowStates, ledgerId)

  /**
   * @param {string} url
   * @param {Record<string, string>} [headers]
   */
  const get = (url, headers = {}) =>
    server.inject({ method: 'GET', url, headers, ...asServiceMaintainer() })

  const kinds = [
    {
      kind: 'an accreditation’s, named after the accreditation held in the year',
      ledgerId: accreditedLedgerId,
      url: accreditedRecords(EXPORTER_NUMBER),
      name: EXPORTER_ACCREDITATION_NUMBER,
      header: ACCREDITED_HEADER,
      load: '1001,,,,,,,'
    },
    {
      kind: 'a registered-only stream’s, named after the registration',
      ledgerId: registeredOnlyLedgerId,
      url: registeredOnlyRecords(REGISTERED_ONLY_NUMBER),
      name: REGISTERED_ONLY_NUMBER,
      header: REGISTERED_ONLY_HEADER,
      load: '1001,,,,,'
    }
  ]
  /** @type {{ accept: string, headers: Record<string, string> }[]} */
  const accepts = [
    { accept: 'no Accept header', headers: {} },
    { accept: 'Accept: text/csv', headers: { accept: 'text/csv' } },
    { accept: 'Accept: JSON:API', headers: { accept: JSON_API_MEDIA_TYPE } },
    {
      accept: 'Accept: application/json',
      headers: { accept: 'application/json' }
    }
  ]

  it.each(
    kinds.flatMap((kind) => accepts.map((accept) => ({ ...kind, ...accept })))
  )(
    'serves $kind CSV attachment, given $accept',
    async ({ ledgerId, url, name, header, load, headers }) => {
      await submitIncompleteLoad(ledgerId)

      const response = await get(url, headers)

      expect(response.statusCode).toBe(StatusCodes.OK)
      expect(response.headers['content-type']).toBe('text/csv; charset=utf-8')
      expect(response.headers['content-disposition']).toBe(
        `attachment; filename="${name}-${YEAR}-incomplete-loads.csv"`
      )
      expect(response.payload).toBe(`${header}\n${load}\n`)
    }
  )

  it.each([
    [
      'an accreditation',
      accreditedLedgerId,
      accreditedRecords(EXPORTER_NUMBER)
    ],
    [
      'a registered-only stream',
      registeredOnlyLedgerId,
      registeredOnlyRecords(REGISTERED_ONLY_NUMBER)
    ]
  ])(
    'is not found, as having no incomplete loads, for %s whose latest submitted log has none',
    async (_stream, ledgerId, url) => {
      await submit(ledgerId)

      const response = await get(url)

      expect(response.statusCode).toBe(StatusCodes.NOT_FOUND)
      expect(documentOf(response)).toEqual({
        errors: [
          expect.objectContaining({
            status: '404',
            code: 'no-incomplete-loads'
          })
        ]
      })
    }
  )

  describe('for an accreditation', () => {
    it('logs the download', async () => {
      await submitIncompleteLoad(accreditedLedgerId)

      await get(accreditedRecords(EXPORTER_NUMBER))

      expect(server.loggerMocks.info).toHaveBeenCalledWith({
        message: `Incomplete loads downloaded: organisationNumber=${organisationNumber}, registrationNumber=${EXPORTER_NUMBER}, accreditationNumber=${EXPORTER_ACCREDITATION_NUMBER}, year=${YEAR}, summaryLogId=log-1`,
        event: {
          category: LOGGING_EVENT_CATEGORIES.SERVER,
          action: LOGGING_EVENT_ACTIONS.REQUEST_SUCCESS,
          reference: 'log-1'
        }
      })
    })

    it('is not found, as having no submitted summary log, when only another accreditation’s stream of the year has one', async () => {
      await submit({
        ...accreditedLedgerId,
        accreditationNumber: LATER_ACCREDITATION_NUMBER
      })

      const response = await get(accreditedRecords(EXPORTER_NUMBER))

      expect(response.statusCode).toBe(StatusCodes.NOT_FOUND)
      expect(documentOf(response)).toEqual({
        errors: [
          expect.objectContaining({
            status: '404',
            code: 'no-submitted-summary-log'
          })
        ]
      })
    })

    it('is not found, as having no accreditation, for a slot the registration holds nothing in', async () => {
      await submit(registeredOnlyLedgerId)

      const response = await get(accreditedRecords(REGISTERED_ONLY_NUMBER))

      expect(response.statusCode).toBe(StatusCodes.NOT_FOUND)
      expect(documentOf(response)).toEqual({
        errors: [
          expect.objectContaining({ status: '404', code: 'no-accreditation' })
        ]
      })
    })

    it('is not found, as not linkable, for a year no later template links to, even with a submitted log', async () => {
      await submit({
        ...accreditedLedgerId,
        accreditationNumber: LATER_ACCREDITATION_NUMBER,
        year: LATER_YEAR
      })

      const response = await get(accreditedRecords(EXPORTER_NUMBER, LATER_YEAR))

      expect(response.statusCode).toBe(StatusCodes.NOT_FOUND)
      expect(documentOf(response)).toEqual({
        errors: [
          expect.objectContaining({ status: '404', code: 'not-linkable' })
        ]
      })
    })
  })

  describe('for a registered-only stream', () => {
    it('logs the download, with no accreditation', async () => {
      await submitIncompleteLoad(registeredOnlyLedgerId)

      await get(registeredOnlyRecords(REGISTERED_ONLY_NUMBER))

      expect(server.loggerMocks.info).toHaveBeenCalledWith(
        expect.objectContaining({
          message: `Incomplete loads downloaded: organisationNumber=${organisationNumber}, registrationNumber=${REGISTERED_ONLY_NUMBER}, accreditationNumber=none, year=${YEAR}, summaryLogId=log-1`
        })
      )
    })

    it('is not found, as having no submitted summary log, when only the registration’s accredited stream has one', async () => {
      await submit(accreditedLedgerId)

      const response = await get(registeredOnlyRecords(EXPORTER_NUMBER))

      expect(response.statusCode).toBe(StatusCodes.NOT_FOUND)
      expect(documentOf(response)).toEqual({
        errors: [
          expect.objectContaining({
            status: '404',
            code: 'no-submitted-summary-log'
          })
        ]
      })
    })
  })

  it.each([
    ['an accreditation', accreditedRecords(REPROCESSOR_NUMBER)],
    ['a registered-only stream', registeredOnlyRecords(REPROCESSOR_NUMBER)]
  ])(
    'is not found, as not an exporter, for a reprocessor’s %s, even with a submitted log',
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

      expect(response.statusCode).toBe(StatusCodes.NOT_FOUND)
      expect(documentOf(response)).toEqual({
        errors: [
          expect.objectContaining({ status: '404', code: 'not-an-exporter' })
        ]
      })
    }
  )

  it.each([
    [
      'organisation',
      `/organisations/999999/registrations/${EXPORTER_NUMBER}/accreditations/${YEAR}/incomplete-loads/records.csv`
    ],
    ['registration', accreditedRecords('R26EX9999999999PL')],
    ['registration', registeredOnlyRecords('R26EX9999999999PL')]
  ])('is not found for an unknown %s', async (_what, url) => {
    const response = await get(url)

    expect(response.statusCode).toBe(StatusCodes.NOT_FOUND)
    expect(documentOf(response)).toEqual({
      errors: [expect.objectContaining({ status: '404', code: 'not-found' })]
    })
  })

  it.each([
    ['a year that is not a year', accreditedRecords(EXPORTER_NUMBER, 'abc')],
    [
      'a year that is not a year',
      registeredOnlyRecords(EXPORTER_NUMBER, 'abc')
    ],
    ['a malformed registration number', accreditedRecords('not-a-number')]
  ])('refuses a path with %s', async (_what, url) => {
    const response = await get(url)

    expect(response.statusCode).toBe(StatusCodes.BAD_REQUEST)
    expect(documentOf(response)).toEqual({
      errors: [expect.objectContaining({ status: '400', code: 'invalid-path' })]
    })
  })

  it('refuses a query parameter', async () => {
    const response = await get(`${accreditedRecords(EXPORTER_NUMBER)}?foo=1`)

    expect(response.statusCode).toBe(StatusCodes.BAD_REQUEST)
    expect(documentOf(response)).toEqual({
      errors: [
        expect.objectContaining({
          status: '400',
          code: 'unsupported-parameter',
          source: { parameter: 'foo' }
        })
      ]
    })
  })
})

/**
 * Who may download, over real tokens: injected credentials can't show which
 * scopes a caller earns.
 */
describe('GET the incomplete loads records access control', () => {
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
    const year = YEAR
    /** @param {{ organisationNumber: OrganisationNumber }} org */
    const recordsOf = ({ organisationNumber }) =>
      `/organisations/${organisationNumber}/registrations/REG${organisationNumber}/accreditations/${year}/incomplete-loads/records.csv`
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
    own = recordsOf(ownOrganisation)
    other = recordsOf(otherOrganisation)
    const laggingStores = createLaggingStores()
    const rowStates = createInMemorySummaryLogRowStatesRepository(
      undefined,
      laggingStores
    )()
    server = await createTestServer({
      laggingStores,
      repositories: {
        summaryLogRowStatesRepository: rowStates,
        organisationAdministrationRepository: organisationsRepositoryFactory,
        organisationReadRepository: createInMemoryOrganisationReadRepository(
          [ownOrganisation, otherOrganisation].map(({ organisationNumber }) =>
            buildReadOrganisation({
              organisationNumber,
              registrations: {
                [`REG${organisationNumber}`]: buildReadExporterRegistration({
                  accreditations: accreditationsByYear(
                    buildReadExporterAccreditation({
                      accreditationNumber: toAccreditationNumber(
                        `ACC${organisationNumber}`
                      ),
                      year
                    })
                  )
                })
              }
            })
          )
        )
      }
    })
    for (const { organisationNumber } of [ownOrganisation, otherOrganisation]) {
      await submitIncompleteLoadTo(server, rowStates, {
        organisationNumber,
        registrationNumber: toRegistrationNumber(`REG${organisationNumber}`),
        accreditationNumber: toAccreditationNumber(`ACC${organisationNumber}`),
        year
      })
    }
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
      'an operator downloading their own organisation’s',
      defraIdMockAuthTokens.validToken
    ],
    ['a regulator standard user', entraIdMockAuthTokens.regulatorToken],
    ['a service maintainer', entraIdMockAuthTokens.validToken]
  ])('serves %s', async (_who, token) => {
    const response = await getWithToken(token)

    expect(response.statusCode).toBe(StatusCodes.OK)
  })

  it('refuses an operator downloading another organisation’s', async () => {
    const response = await getWithToken(defraIdMockAuthTokens.validToken, other)

    expect(response.statusCode).toBe(StatusCodes.FORBIDDEN)
  })

  it('refuses a caller who is not authenticated', async () => {
    const response = await server.inject({ method: 'GET', url: own })

    expect(response.statusCode).toBe(StatusCodes.UNAUTHORIZED)
  })
})
