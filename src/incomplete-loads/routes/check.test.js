import { StatusCodes } from 'http-status-codes'

import { currentUtcYear, toYear } from '#common/helpers/dates/year.js'
import { JSON_API_MEDIA_TYPE } from '#common/helpers/json-api.js'
import {
  toAccreditationNumber,
  toRegistrationNumber
} from '#domain/organisations/numbers.js'
import { toSummaryLogFileId } from '#domain/summary-logs/ids.js'
import { PROCESSING_TYPES } from '#domain/summary-logs/meta-fields.js'
import { RECEIVED_LOADS_FIELDS } from '#domain/summary-logs/table-schemas/exporter/fields.js'
import { LOADS_EXPORTED_FIELDS } from '#domain/summary-logs/table-schemas/exporter-registered-only/fields.js'
import { WASTE_RECORD_TYPE } from '#domain/waste-records/model.js'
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
import { buildLedgerEvent } from '#waste-balances/repository/ledger-test-data.js'
import { createInMemorySummaryLogRowStatesRepository } from '#waste-records/repository/inmemory.js'
import { buildSummaryLogRowStateEntry } from '#waste-records/repository/test-data.js'

/** @import { OrganisationNumber } from '#domain/organisations/numbers.js' */
/** @import { WasteBalanceLedgerId } from '#waste-balances/repository/ledger-schema.js' */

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
 * @param {number | string} year
 */
const accreditedCheck = (registrationNumber, year = YEAR) =>
  `${registration(registrationNumber)}/accreditations/${year}/incomplete-loads`

const registeredOnlyCheck = `${registration(REGISTERED_ONLY_NUMBER)}/incomplete-loads/${YEAR}`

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

/**
 * @param {string} rowId
 * @param {Record<string, unknown>} [data]
 */
const receivedForExport = (rowId, data = {}) =>
  buildSummaryLogRowStateEntry({
    rowId,
    wasteRecordType: WASTE_RECORD_TYPE.EXPORTED,
    processingType: PROCESSING_TYPES.EXPORTER,
    data: { [RECEIVED_LOADS_FIELDS.ROW_ID]: Number(rowId), ...data }
  })

/** @param {string} rowId */
const receivedOverseas = (rowId) =>
  receivedForExport(rowId, {
    [RECEIVED_LOADS_FIELDS.DATE_RECEIVED_BY_OSR]: '2026-06-01'
  })

/**
 * @param {string} rowId
 * @param {Record<string, unknown>} [data]
 */
const loadExported = (rowId, data = {}) =>
  buildSummaryLogRowStateEntry({
    rowId,
    wasteRecordType: WASTE_RECORD_TYPE.EXPORTED,
    processingType: PROCESSING_TYPES.EXPORTER_REGISTERED_ONLY,
    data: { [LOADS_EXPORTED_FIELDS.ROW_ID]: Number(rowId), ...data }
  })

/** @param {{ headers: Record<string, unknown>, payload: string }} response */
const documentOf = (response) => {
  expect(response.headers['content-type']).toBe(JSON_API_MEDIA_TYPE)
  return JSON.parse(response.payload)
}

describe('GET the incomplete loads check', () => {
  setupAuthContext()

  /** @type {Awaited<ReturnType<typeof createTestServer>>} */
  let server
  /** @type {ReturnType<ReturnType<typeof createInMemorySummaryLogRowStatesRepository>>} */
  let rowStates

  beforeEach(async () => {
    rowStates = createInMemorySummaryLogRowStatesRepository()()
    server = await createTestServer({
      repositories: {
        organisationReadRepository: createInMemoryOrganisationReadRepository([
          organisation
        ]),
        summaryLogRowStatesRepository: () => rowStates
      }
    })
  })

  /**
   * Records a submission of the rows to the ledger, as its latest.
   *
   * @param {WasteBalanceLedgerId} ledgerId
   * @param {string} summaryLogId
   * @param {ReturnType<typeof buildSummaryLogRowStateEntry>[]} rows
   * @param {number} [number]
   */
  const submit = async (ledgerId, summaryLogId, rows, number = 1) => {
    await rowStates.upsertSummaryLogRowStates(
      ledgerId,
      rows,
      toSummaryLogFileId(summaryLogId)
    )
    await server.app.ledgerRepository.appendEvents([
      buildLedgerEvent({
        ...ledgerId,
        number,
        payload: {
          summaryLogId: toSummaryLogFileId(summaryLogId),
          creditTotal: 0
        }
      })
    ])
  }

  /** @param {string} url */
  const get = (url) =>
    server.inject({ method: 'GET', url, ...asServiceMaintainer() })

  /** @param {string} url */
  const hasIncompleteLoadsAt = async (url) => {
    const response = await get(url)
    expect(response.statusCode).toBe(StatusCodes.OK)
    return documentOf(response).data.attributes.hasIncompleteLoads
  }

  it('is true, with a records link, when the accreditation’s latest submitted log has an incomplete load', async () => {
    await submit(accreditedLedgerId, 'log-1', [
      receivedOverseas('1001'),
      receivedForExport('1002')
    ])

    const response = await get(accreditedCheck(EXPORTER_NUMBER))

    expect(response.statusCode).toBe(StatusCodes.OK)
    expect(documentOf(response)).toEqual({
      data: {
        type: 'incompleteLoads',
        id: `${organisationNumber}/${EXPORTER_NUMBER}/${YEAR}/${EXPORTER_ACCREDITATION_NUMBER}`,
        links: {
          self: accreditedCheck(EXPORTER_NUMBER),
          records: `${accreditedCheck(EXPORTER_NUMBER)}/records.csv`
        },
        attributes: { hasIncompleteLoads: true }
      },
      links: { self: accreditedCheck(EXPORTER_NUMBER) }
    })
  })

  it('is true, with a records link, when the registered-only latest submitted log has an incomplete load', async () => {
    await submit(registeredOnlyLedgerId, 'log-1', [
      loadExported('1001', {
        [LOADS_EXPORTED_FIELDS.WAS_THE_WASTE_REFUSED]: 'No',
        [LOADS_EXPORTED_FIELDS.WAS_THE_WASTE_STOPPED]: 'No'
      }),
      loadExported('1002', {
        [LOADS_EXPORTED_FIELDS.WAS_THE_WASTE_REFUSED]: 'Yes',
        [LOADS_EXPORTED_FIELDS.WAS_THE_WASTE_STOPPED]: 'No'
      })
    ])

    const response = await get(registeredOnlyCheck)

    expect(response.statusCode).toBe(StatusCodes.OK)
    expect(documentOf(response)).toEqual({
      data: {
        type: 'incompleteLoads',
        id: `${organisationNumber}/${REGISTERED_ONLY_NUMBER}/${YEAR}`,
        links: {
          self: registeredOnlyCheck,
          records: `${registeredOnlyCheck}/records.csv`
        },
        attributes: { hasIncompleteLoads: true }
      },
      links: { self: registeredOnlyCheck }
    })
  })

  it('is false, with no records link, when the stream has no submitted log', async () => {
    const response = await get(accreditedCheck(EXPORTER_NUMBER))

    expect(response.statusCode).toBe(StatusCodes.OK)
    expect(documentOf(response).data).toEqual({
      type: 'incompleteLoads',
      id: `${organisationNumber}/${EXPORTER_NUMBER}/${YEAR}/${EXPORTER_ACCREDITATION_NUMBER}`,
      links: { self: accreditedCheck(EXPORTER_NUMBER) },
      attributes: { hasIncompleteLoads: false }
    })
  })

  it('is false when every load of the latest submitted log is complete', async () => {
    await submit(accreditedLedgerId, 'log-1', [
      receivedOverseas('1001'),
      receivedForExport('1002', {
        [RECEIVED_LOADS_FIELDS.WAS_THE_WASTE_REFUSED]: 'Yes',
        [RECEIVED_LOADS_FIELDS.DATE_THE_REFUSED_STOPPED_WASTE_REPATRIATED]:
          '2026-09-01'
      })
    ])

    expect(await hasIncompleteLoadsAt(accreditedCheck(EXPORTER_NUMBER))).toBe(
      false
    )
  })

  it('is false once a resubmission completes the last incomplete load', async () => {
    await submit(accreditedLedgerId, 'log-1', [
      receivedOverseas('1001'),
      receivedForExport('1002')
    ])
    await submit(
      accreditedLedgerId,
      'log-2',
      [receivedOverseas('1001'), receivedOverseas('1002')],
      2
    )

    expect(await hasIncompleteLoadsAt(accreditedCheck(EXPORTER_NUMBER))).toBe(
      false
    )
  })

  it('is false for a reprocessor, whose tables link no years', async () => {
    await submit(
      {
        organisationNumber,
        registrationNumber: REPROCESSOR_NUMBER,
        accreditationNumber: ACCREDITATION_NUMBER,
        year: YEAR
      },
      'log-1',
      [
        buildSummaryLogRowStateEntry({
          rowId: '1001',
          processingType: PROCESSING_TYPES.REPROCESSOR_INPUT,
          data: {}
        })
      ]
    )

    expect(
      await hasIncompleteLoadsAt(accreditedCheck(REPROCESSOR_NUMBER))
    ).toBe(false)
  })

  it('is false for a year no later year’s template links to yet', async () => {
    await submit(
      {
        ...accreditedLedgerId,
        accreditationNumber: LATER_ACCREDITATION_NUMBER,
        year: LATER_YEAR
      },
      'log-1',
      [receivedForExport('1001')]
    )

    expect(
      await hasIncompleteLoadsAt(accreditedCheck(EXPORTER_NUMBER, LATER_YEAR))
    ).toBe(false)
  })

  it('is not found for an accreditation slot the registration holds nothing in', async () => {
    const response = await get(accreditedCheck(REGISTERED_ONLY_NUMBER))

    expect(response.statusCode).toBe(StatusCodes.NOT_FOUND)
    expect(documentOf(response)).toEqual({
      errors: [
        {
          status: '404',
          code: 'no-accreditation',
          title: 'The registration holds no accreditation for this year'
        }
      ]
    })
  })

  it('refuses a client that does not accept JSON:API', async () => {
    const response = await server.inject({
      method: 'GET',
      url: accreditedCheck(EXPORTER_NUMBER),
      headers: { accept: 'text/csv' },
      ...asServiceMaintainer()
    })

    expect(response.statusCode).toBe(StatusCodes.NOT_ACCEPTABLE)
  })

  it('refuses a path whose year is not a year', async () => {
    const response = await get(accreditedCheck(EXPORTER_NUMBER, 'abc'))

    expect(response.statusCode).toBe(StatusCodes.BAD_REQUEST)
    expect(documentOf(response)).toEqual({
      errors: [expect.objectContaining({ status: '400', code: 'invalid-path' })]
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
  ])('returns 200 for %s', async (_who, token) => {
    const response = await getWithToken(token)

    expect(response.statusCode).toBe(StatusCodes.OK)
  })

  it('returns 403 for an operator checking another organisation', async () => {
    const response = await getWithToken(defraIdMockAuthTokens.validToken, other)

    expect(response.statusCode).toBe(StatusCodes.FORBIDDEN)
  })

  it('returns 403 for an operator linked to no organisation in the service', async () => {
    const response = await getWithToken(
      generateValidTokenWith({
        currentRelationshipId: 'org-relationship-id',
        relationships: ['org-relationship-id:company-002:another-company-name']
      })
    )

    expect(response.statusCode).toBe(StatusCodes.FORBIDDEN)
  })

  it('returns 401 when not authenticated', async () => {
    const response = await server.inject({ method: 'GET', url: own })

    expect(response.statusCode).toBe(StatusCodes.UNAUTHORIZED)
  })
})
