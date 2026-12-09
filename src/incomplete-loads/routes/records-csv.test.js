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
  buildReadApprovedOrganisation,
  buildReadExporterAccreditation,
  buildReadExporterRegistration,
  buildReadOrganisation,
  createInMemoryOrganisationReadRepository,
  EXPORTER_ACCREDITATION_NUMBER,
  EXPORTER_NUMBER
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
import { buildLedgerEvent } from '#waste-balances/repository/ledger-test-data.js'
import { createInMemorySummaryLogRowStatesRepository } from '#waste-records/repository/inmemory.js'
import {
  buildRowStateLink,
  buildSummaryLogRowStateEntry
} from '#waste-records/repository/test-data.js'

/** @import { OrganisationNumber } from '#domain/organisations/numbers.js' */
/** @import { WasteBalanceLedgerId } from '#waste-balances/repository/ledger-schema.js' */

const YEAR = toYear(2026)
const LATER_YEAR = toYear(2027)
const LATER_ACCREDITATION_NUMBER = toAccreditationNumber('A27EX5001180042PL')
const REGISTERED_ONLY_NUMBER = toRegistrationNumber('R26EX5001180099PL')
const ACCREDITED_ONE_YEAR_NUMBER = toRegistrationNumber('R26EX5001180077PL')
const ONE_YEAR_ACCREDITATION_NUMBER = toAccreditationNumber('A26EX5001180077PL')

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
    [ACCREDITED_ONE_YEAR_NUMBER]: buildReadExporterRegistration({
      accreditations: accreditationsByYear(
        buildReadExporterAccreditation({
          accreditationNumber: ONE_YEAR_ACCREDITATION_NUMBER,
          year: YEAR
        })
      )
    }),
    [REGISTERED_ONLY_NUMBER]: buildReadExporterRegistration()
  }
})
const { organisationNumber } = organisation

/** @param {string} registrationNumber */
const registration = (registrationNumber) =>
  `/organisations/${organisationNumber}/registrations/${registrationNumber}`

/** @param {string} registrationNumber */
const accreditedCsv = (registrationNumber) =>
  `${registration(registrationNumber)}/accreditations/${YEAR}/incomplete-loads/records.csv`

const registeredOnlyCsv = `${registration(REGISTERED_ONLY_NUMBER)}/incomplete-loads/${YEAR}/records.csv`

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

const ACCREDITED_HEADINGS = [
  'Row ID',
  "Linked from this year's row ID",
  'Why this load is incomplete',
  'Date received for export',
  'EWC code',
  'Description of waste received',
  'Tonnage of UK packaging waste received for export (Automatically calculated)',
  'Tonnage of UK packaging waste exported (Recyclable proportion only)',
  'Date of export',
  'Container or trailer number, or IMO vessel number if bulk shipment',
  "Approved overseas reprocessor's ID",
  'Did you export the waste through an interim site? (If yes, provide information in the next two columns)',
  'Interim site ID (If applicable)',
  'Supplier name',
  'Was the waste refused by the recipient destination?',
  'Was the waste stopped during the course of export?',
  'Your reference',
  'Weighbridge ticket number or scales reference',
  "Approved overseas reprocessor's site name"
]

const REGISTERED_ONLY_HEADINGS = [
  'Row ID',
  "Linked from this year's row ID",
  'Why this load is incomplete',
  'Tonnage of UK packaging waste exported (Recyclable proportion only)',
  'Date of export',
  "Registered overseas reprocessor's ID",
  'Was the waste refused by the recipient destination?',
  'Was the waste stopped during the course of export?',
  'Registered overseas reprocessor’s site name',
  "Registered overseas reprocessor's country",
  'Container or trailer number, or IMO vessel number if bulk shipment'
]

/**
 * A CSV line of cells holding no quote.
 *
 * @param {string[]} cells
 */
const csvLine = (cells) =>
  cells.map((cell) => (cell.includes(',') ? `"${cell}"` : cell)).join(',')

/**
 * A CSV line of the given cells, then blanks to the width of the headings.
 *
 * @param {string[]} headings
 * @param {string[]} cells
 */
const rowLine = (headings, cells) =>
  csvLine([...cells, ...Array(headings.length - cells.length).fill('')])

/** @param {string} payload */
const linesOf = (payload) => payload.split('\n').filter((line) => line !== '')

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

/**
 * A later year's row linked to a row of the year.
 *
 * @param {ReturnType<typeof buildSummaryLogRowStateEntry>} row
 * @param {string} previousYearRowId
 */
const linkedTo = (row, previousYearRowId) => ({
  ...row,
  link: buildRowStateLink({ year: YEAR, rowId: previousYearRowId })
})

describe('GET the incomplete loads CSV', () => {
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

  /**
   * @param {string} url
   * @param {Record<string, string>} [headers]
   */
  const get = (url, headers = {}) =>
    server.inject({ method: 'GET', url, headers, ...asServiceMaintainer() })

  /** @param {string} url */
  const linesAt = async (url) => {
    const response = await get(url)
    expect(response.statusCode).toBe(StatusCodes.OK)
    return linesOf(response.payload)
  }

  it('lists the accreditation’s incomplete loads with the 2026 columns, in row ID order', async () => {
    await submit(accreditedLedgerId, 'log-1', [
      receivedForExport('10001'),
      receivedOverseas('1002'),
      receivedForExport('1003', {
        [RECEIVED_LOADS_FIELDS.DATE_RECEIVED_FOR_EXPORT]: '2026-05-01',
        [RECEIVED_LOADS_FIELDS.EWC_CODE]: '15 01 01',
        [RECEIVED_LOADS_FIELDS.DESCRIPTION_WASTE]: 'Paper - other',
        [RECEIVED_LOADS_FIELDS.TONNAGE_RECEIVED_FOR_EXPORT]: 20.5,
        [RECEIVED_LOADS_FIELDS.TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED]: 19,
        [RECEIVED_LOADS_FIELDS.DATE_OF_EXPORT]: '2026-05-10',
        [RECEIVED_LOADS_FIELDS.CONTAINER_NUMBER]: 'CONT123',
        [RECEIVED_LOADS_FIELDS.OSR_ID]: 7,
        [RECEIVED_LOADS_FIELDS.DID_WASTE_PASS_THROUGH_AN_INTERIM_SITE]: 'Yes',
        [RECEIVED_LOADS_FIELDS.INTERIM_SITE_ID]: 12,
        [RECEIVED_LOADS_FIELDS.SUPPLIER_NAME]: 'Supplier Co',
        [RECEIVED_LOADS_FIELDS.WAS_THE_WASTE_REFUSED]: 'No',
        [RECEIVED_LOADS_FIELDS.WAS_THE_WASTE_STOPPED]: 'No',
        [RECEIVED_LOADS_FIELDS.YOUR_REFERENCE]: 'REF-1',
        [RECEIVED_LOADS_FIELDS.WEIGHBRIDGE_TICKET]: 'WB-1',
        [RECEIVED_LOADS_FIELDS.OSR_NAME]: 'Overseas Site',
        [RECEIVED_LOADS_FIELDS.NET_WEIGHT]: 21
      }),
      receivedForExport('1001', {
        [RECEIVED_LOADS_FIELDS.WAS_THE_WASTE_REFUSED]: 'Yes'
      })
    ])

    const response = await get(accreditedCsv(EXPORTER_NUMBER))

    expect(response.statusCode).toBe(StatusCodes.OK)
    expect(response.headers['content-type']).toBe('text/csv; charset=utf-8')
    expect(response.headers['content-disposition']).toBe(
      `attachment; filename="${EXPORTER_ACCREDITATION_NUMBER}-2026-incomplete-loads.csv"`
    )
    expect(linesOf(response.payload)).toEqual([
      csvLine(ACCREDITED_HEADINGS),
      rowLine(ACCREDITED_HEADINGS, [
        '1001',
        '',
        'Refused or stopped, not yet repatriated',
        ...Array(11).fill(''),
        'Yes'
      ]),
      csvLine([
        '1003',
        '',
        'Not yet received by overseas reprocessor',
        '2026-05-01',
        '15 01 01',
        'Paper - other',
        '20.5',
        '19',
        '2026-05-10',
        'CONT123',
        '7',
        'Yes',
        '12',
        'Supplier Co',
        'No',
        'No',
        'REF-1',
        'WB-1',
        'Overseas Site'
      ]),
      rowLine(ACCREDITED_HEADINGS, ['10001', '', 'Not yet exported'])
    ])
  })

  it('lists the registered-only incomplete loads with the 2026 columns, named for the registration', async () => {
    await submit(registeredOnlyLedgerId, 'log-1', [
      loadExported('2002', {
        [LOADS_EXPORTED_FIELDS.WAS_THE_WASTE_REFUSED]: 'No',
        [LOADS_EXPORTED_FIELDS.WAS_THE_WASTE_STOPPED]: 'No'
      }),
      loadExported('2003'),
      loadExported('2001', {
        [LOADS_EXPORTED_FIELDS.TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED]: 9.5,
        [LOADS_EXPORTED_FIELDS.DATE_OF_EXPORT]: '2026-12-20',
        [LOADS_EXPORTED_FIELDS.OSR_ID]: 100,
        [LOADS_EXPORTED_FIELDS.BASEL_EXPORT_CODE]: 'B3020',
        [LOADS_EXPORTED_FIELDS.WAS_THE_WASTE_REFUSED]: 'No',
        [LOADS_EXPORTED_FIELDS.WAS_THE_WASTE_STOPPED]: 'Yes',
        [LOADS_EXPORTED_FIELDS.OSR_NAME]: 'Overseas Site',
        [LOADS_EXPORTED_FIELDS.OSR_COUNTRY]: 'Vietnam-VN',
        [LOADS_EXPORTED_FIELDS.CUSTOMS_CODES]: '123456',
        [LOADS_EXPORTED_FIELDS.CONTAINER_NUMBER]: 'CONT123'
      })
    ])

    const response = await get(registeredOnlyCsv)

    expect(response.statusCode).toBe(StatusCodes.OK)
    expect(response.headers['content-disposition']).toBe(
      `attachment; filename="${REGISTERED_ONLY_NUMBER}-2026-incomplete-loads.csv"`
    )
    expect(linesOf(response.payload)).toEqual([
      csvLine(REGISTERED_ONLY_HEADINGS),
      csvLine([
        '2001',
        '',
        'Refused or stopped, not yet repatriated',
        '9.5',
        '2026-12-20',
        '100',
        'No',
        'Yes',
        'Overseas Site',
        'Vietnam-VN',
        'CONT123'
      ]),
      rowLine(REGISTERED_ONLY_HEADINGS, [
        '2003',
        '',
        'Refused or stopped not recorded'
      ])
    ])
  })

  it('fills in the row ID of the later year’s row linked to a load', async () => {
    await submit(accreditedLedgerId, 'log-2026', [
      receivedForExport('1001'),
      receivedForExport('1002')
    ])
    await submit(
      {
        ...accreditedLedgerId,
        accreditationNumber: LATER_ACCREDITATION_NUMBER,
        year: LATER_YEAR
      },
      'log-2027',
      [receivedForExport('1001'), linkedTo(receivedForExport('1007'), '1002')]
    )

    expect(await linesAt(accreditedCsv(EXPORTER_NUMBER))).toEqual([
      csvLine(ACCREDITED_HEADINGS),
      rowLine(ACCREDITED_HEADINGS, ['1001', '', 'Not yet exported']),
      rowLine(ACCREDITED_HEADINGS, ['1002', '1007', 'Not yet exported'])
    ])
  })

  it('fills in the row ID of the later year’s registered-only row linked to a load', async () => {
    await submit(registeredOnlyLedgerId, 'log-2026', [loadExported('2001')])
    await submit({ ...registeredOnlyLedgerId, year: LATER_YEAR }, 'log-2027', [
      linkedTo(loadExported('2005'), '2001')
    ])

    expect(await linesAt(registeredOnlyCsv)).toEqual([
      csvLine(REGISTERED_ONLY_HEADINGS),
      rowLine(REGISTERED_ONLY_HEADINGS, [
        '2001',
        '2005',
        'Refused or stopped not recorded'
      ])
    ])
  })

  it('leaves linked-from blank when the registration holds no accreditation the later year', async () => {
    await submit(
      {
        ...accreditedLedgerId,
        registrationNumber: ACCREDITED_ONE_YEAR_NUMBER,
        accreditationNumber: ONE_YEAR_ACCREDITATION_NUMBER
      },
      'log-2026',
      [receivedForExport('1001')]
    )

    expect(await linesAt(accreditedCsv(ACCREDITED_ONE_YEAR_NUMBER))).toEqual([
      csvLine(ACCREDITED_HEADINGS),
      rowLine(ACCREDITED_HEADINGS, ['1001', '', 'Not yet exported'])
    ])
  })

  it('holds the header row alone when the stream has no submitted log', async () => {
    expect(await linesAt(accreditedCsv(EXPORTER_NUMBER))).toEqual([
      csvLine(ACCREDITED_HEADINGS)
    ])
  })

  it('holds the header row alone when every load is complete', async () => {
    await submit(registeredOnlyLedgerId, 'log-1', [
      loadExported('2001', {
        [LOADS_EXPORTED_FIELDS.WAS_THE_WASTE_REFUSED]: 'No',
        [LOADS_EXPORTED_FIELDS.WAS_THE_WASTE_STOPPED]: 'No'
      })
    ])

    expect(await linesAt(registeredOnlyCsv)).toEqual([
      csvLine(REGISTERED_ONLY_HEADINGS)
    ])
  })

  it('drops a load a resubmission completes', async () => {
    await submit(accreditedLedgerId, 'log-1', [
      receivedForExport('1001'),
      receivedForExport('1002')
    ])
    await submit(
      accreditedLedgerId,
      'log-2',
      [receivedForExport('1001'), receivedOverseas('1002')],
      2
    )

    expect(await linesAt(accreditedCsv(EXPORTER_NUMBER))).toEqual([
      csvLine(ACCREDITED_HEADINGS),
      rowLine(ACCREDITED_HEADINGS, ['1001', '', 'Not yet exported'])
    ])
  })

  it('keeps a cell from opening as a formula', async () => {
    await submit(registeredOnlyLedgerId, 'log-1', [
      loadExported('2001', {
        [LOADS_EXPORTED_FIELDS.CONTAINER_NUMBER]: '=HYPERLINK("x")'
      })
    ])

    const [, row] = await linesAt(registeredOnlyCsv)

    expect(row).toMatch(/,"'=HYPERLINK\(""x""\)"$/)
  })

  it('answers a client that accepts only CSV', async () => {
    const response = await get(accreditedCsv(EXPORTER_NUMBER), {
      accept: 'text/csv'
    })

    expect(response.statusCode).toBe(StatusCodes.OK)
  })

  it('logs the download', async () => {
    await get(registeredOnlyCsv)

    expect(server.loggerMocks.info).toHaveBeenCalledWith(
      expect.objectContaining({
        message: `Incomplete loads downloaded for ${organisationNumber}/${REGISTERED_ONLY_NUMBER}/2026`
      })
    )
  })

  it('is not found for an accreditation slot the registration holds nothing in', async () => {
    const response = await get(accreditedCsv(REGISTERED_ONLY_NUMBER))

    expect(response.statusCode).toBe(StatusCodes.NOT_FOUND)
    expect(response.headers['content-type']).toBe(JSON_API_MEDIA_TYPE)
    expect(JSON.parse(response.payload)).toEqual({
      errors: [
        {
          status: '404',
          code: 'no-accreditation',
          title: 'The registration holds no accreditation for this year'
        }
      ]
    })
  })
})

/**
 * Who may download, over real tokens: injected credentials can't show which
 * scopes a caller earns.
 */
describe('GET the incomplete loads CSV access control', () => {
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
    const csvOf = ({ organisationNumber }) =>
      `/organisations/${organisationNumber}/registrations/REG${organisationNumber}/accreditations/${currentUtcYear()}/incomplete-loads/records.csv`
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
    own = csvOf(ownOrganisation)
    other = csvOf(otherOrganisation)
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
      'an operator downloading their own organisation’s',
      defraIdMockAuthTokens.validToken
    ],
    ['a regulator standard user', entraIdMockAuthTokens.regulatorToken]
  ])('returns 200 for %s', async (_who, token) => {
    const response = await getWithToken(token)

    expect(response.statusCode).toBe(StatusCodes.OK)
  })

  it('returns 403 for an operator downloading another organisation’s', async () => {
    const response = await getWithToken(defraIdMockAuthTokens.validToken, other)

    expect(response.statusCode).toBe(StatusCodes.FORBIDDEN)
  })
})
