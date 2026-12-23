import { currentUtcYear, toYear } from '#common/helpers/dates/year.js'
import { StatusCodes } from 'http-status-codes'
import {
  createInMemoryOrganisationReadRepository,
  accreditationsByYear,
  buildReadAccreditation,
  buildReadExporterAccreditation,
  buildReadApprovedOrganisation,
  buildReadExporterRegistration,
  buildReadOrganisation,
  buildReadReprocessorRegistration,
  withStandingThrough,
  ACCREDITATION_NUMBER,
  EXPORTER_ACCREDITATION_NUMBER,
  EXPORTER_NUMBER,
  REPROCESSOR_NUMBER
} from '#organisation-read-model/test-support.js'

import { config } from '#root/config.js'
import { createTestServer } from '#test/create-test-server.js'
import { asOperator, asServiceMaintainer } from '#test/inject-auth.js'
import {
  toAccreditationNumber,
  toRegistrationNumber
} from '#domain/organisations/numbers.js'
import { setupAuthContext } from '#vite/helpers/setup-auth-mocking.js'
import { createActiveOrgBuilder } from '#vite/helpers/build-active-org.js'
import {
  COMPANY_2_ID,
  defraIdMockAuthTokens,
  generateValidTokenWith
} from '#vite/helpers/create-defra-id-test-tokens.js'
import { entraIdMockAuthTokens } from '#vite/helpers/create-entra-id-test-tokens.js'
import { createOrganisationBuilders } from '#repositories/organisations/contract/test-data.js'
import { createInMemoryOrganisationsRepository } from '#repositories/organisations/inmemory.js'
import { createInMemoryLedgerRepository } from '#waste-balances/repository/ledger-inmemory.js'
import { LEDGER_EVENT_KIND } from '#waste-balances/repository/ledger-schema.js'
import {
  buildLedgerEvent,
  buildPrnCreatedEvent,
  buildPrnIssuedEvent,
  seedLedgerEvents
} from '#waste-balances/repository/ledger-test-helpers.js'
import {
  buildAccreditationSnapshot,
  createInMemoryPackagingRecyclingNotesRepository,
  createMockIssuedPrn
} from '#packaging-recycling-notes/test-support.js'

/** @import { OrganisationNumber } from '#domain/organisations/numbers.js' */

const organisationBuilders = createOrganisationBuilders()
const buildActiveOrg = createActiveOrgBuilder(organisationBuilders)

const REGISTERED_ONLY_NUMBER = toRegistrationNumber('R26ER5001180099PL')

const servedExporter = () =>
  buildReadExporterRegistration({
    accreditations: accreditationsByYear(
      buildReadExporterAccreditation({
        accreditationNumber: EXPORTER_ACCREDITATION_NUMBER
      })
    )
  })

const organisation = buildReadOrganisation({
  registrations: {
    [REGISTERED_ONLY_NUMBER]: withStandingThrough(
      buildReadReprocessorRegistration({
        status: {
          current: 'approved',
          lastUpdatedAt: '2024-02-01T09:00:00.000Z',
          timeline: [{ status: 'approved', at: '2024-02-01T00:00:00.000Z' }]
        }
      }),
      toYear(2026)
    ),
    [REPROCESSOR_NUMBER]: buildReadReprocessorRegistration({
      accreditations: accreditationsByYear(
        buildReadAccreditation({
          accreditationNumber: ACCREDITATION_NUMBER
        })
      )
    }),
    [EXPORTER_NUMBER]: servedExporter()
  }
})
const otherOrganisation = buildReadOrganisation({
  registrations: { [EXPORTER_NUMBER]: servedExporter() }
})

const registrations = `/organisations/${organisation.organisationNumber}/registrations`
const registeredOnlyLedger = (year) =>
  `${registrations}/${REGISTERED_ONLY_NUMBER}/ledger/${year}`
const accreditationPath = (year) =>
  `${registrations}/${REPROCESSOR_NUMBER}/accreditations/${year}`

/**
 * The numbers of a ledger of the test organisation.
 *
 * @param {string} registrationNumber
 * @param {string | null} accreditationNumber
 */
const numbered = (registrationNumber, accreditationNumber) => ({
  organisationNumber: organisation.organisationNumber,
  registrationNumber: toRegistrationNumber(registrationNumber),
  accreditationNumber:
    accreditationNumber === null
      ? null
      : toAccreditationNumber(accreditationNumber)
})

const accreditedLedgerId = numbered(REPROCESSOR_NUMBER, ACCREDITATION_NUMBER)

/** @param {{ payload: string }} response */
const body = (response) => JSON.parse(response.payload)

/** @param {object} overrides */
const registeredOnlyEvent = (overrides) =>
  buildLedgerEvent({
    ...numbered(REGISTERED_ONLY_NUMBER, null),
    ...overrides
  })

describe('ledger and waste balance routes by natural key', () => {
  setupAuthContext()

  /** @type {Awaited<ReturnType<typeof createTestServer>>} */
  let server

  beforeEach(async () => {
    server = await createTestServer({
      repositories: {
        organisationReadRepository: createInMemoryOrganisationReadRepository([
          organisation,
          otherOrganisation
        ])
      }
    })
  })

  /** @param {string} url */
  const get = (url, auth = asServiceMaintainer()) =>
    server.inject({ method: 'GET', url, ...auth })

  describe('GET R/ledger/{year}', () => {
    beforeEach(async () => {
      await seedLedgerEvents(
        server.app.ledgerRepository,
        server.laggingStores,
        [
          registeredOnlyEvent({
            year: toYear(2025),
            number: 1,
            createdAt: new Date('2025-12-31T23:59:59.999Z')
          })
        ]
      )
      await seedLedgerEvents(
        server.app.ledgerRepository,
        server.laggingStores,
        [
          registeredOnlyEvent({
            year: toYear(2026),
            number: 1,
            createdAt: new Date('2026-01-01T00:00:00.000Z'),
            payload: { summaryLogId: 'file-2026', creditTotal: 5 }
          })
        ]
      )
    })

    it('serves the registered-only ledger of the year, and no ids', async () => {
      const response = await get(registeredOnlyLedger(2025))

      expect(response.statusCode).toBe(StatusCodes.OK)
      expect(body(response)).toEqual({
        events: [
          {
            number: 1,
            kind: 'summary-log-submitted',
            createdAt: '2025-12-31T23:59:59.999Z',
            createdBy: { id: 'user-1', name: 'Test User' },
            balance: {
              opening: { total: 0, available: 0 },
              closing: { total: 100, available: 100 }
            },
            summaryLog: { id: 'log-1', creditTotal: 100 }
          }
        ]
      })
    })

    it('serves the next year its own events', async () => {
      const response = await get(registeredOnlyLedger(2026))

      expect(body(response).events.map((event) => event.summaryLog.id)).toEqual(
        ['file-2026']
      )
    })

    it('serves a year the events submitted for it after it ended', async () => {
      await seedLedgerEvents(
        server.app.ledgerRepository,
        server.laggingStores,
        [
          registeredOnlyEvent({
            year: toYear(2025),
            number: 2,
            createdAt: new Date('2026-01-10T09:00:00.000Z'),
            payload: { summaryLogId: 'file-2025-late', creditTotal: 7 }
          })
        ]
      )

      const year = await get(registeredOnlyLedger(2025))
      const nextYear = await get(registeredOnlyLedger(2026))

      expect(body(year).events.map((event) => event.summaryLog.id)).toEqual([
        'log-1',
        'file-2025-late'
      ])
      expect(body(nextYear).events.map((event) => event.summaryLog.id)).toEqual(
        ['file-2026']
      )
    })

    it('serves no events for an approved year with none', async () => {
      const response = await get(registeredOnlyLedger(2024))

      expect(response.statusCode).toBe(StatusCodes.OK)
      expect(body(response)).toEqual({ events: [] })
    })

    it('returns 404 for a year the registration was not approved in', async () => {
      const response = await get(registeredOnlyLedger(2099))

      expect(response.statusCode).toBe(StatusCodes.NOT_FOUND)
    })

    describe('for next year', () => {
      const nextYear = currentUtcYear() + 1

      afterEach(() => {
        config.reset('openNextYear')
      })

      it('finds the year while it is open', async () => {
        config.set('openNextYear', true)

        const response = await get(registeredOnlyLedger(nextYear))

        expect(response.statusCode).toBe(StatusCodes.OK)
        expect(body(response)).toEqual({ events: [] })
      })

      it('returns 404 while it is closed', async () => {
        const response = await get(registeredOnlyLedger(nextYear))

        expect(response.statusCode).toBe(StatusCodes.NOT_FOUND)
      })
    })

    it('returns 404 for an unknown registration number', async () => {
      const response = await get(
        `${registrations}/R26ER0000000000PL/ledger/2026`
      )

      expect(response.statusCode).toBe(StatusCodes.NOT_FOUND)
    })

    it('returns 404 for a registration that belongs to another organisation', async () => {
      const underItsOwner = await get(registeredOnlyLedger(2026))
      const underAnother = await get(
        `/organisations/${otherOrganisation.organisationNumber}/registrations/${REGISTERED_ONLY_NUMBER}/ledger/2026`
      )

      expect(underItsOwner.statusCode).toBe(StatusCodes.OK)
      expect(underAnother.statusCode).toBe(StatusCodes.NOT_FOUND)
      expect(body(underAnother).message).toBe('Registration not found')
    })

    it('returns 404 for an unknown organisation number', async () => {
      const response = await get(
        `/organisations/999999/registrations/${REGISTERED_ONLY_NUMBER}/ledger/2026`
      )

      expect(response.statusCode).toBe(StatusCodes.NOT_FOUND)
    })

    it.each(['abc', '2023', '2101'])(
      'returns 422 for the year %s',
      async (year) => {
        const response = await get(registeredOnlyLedger(year))

        expect(response.statusCode).toBe(StatusCodes.UNPROCESSABLE_ENTITY)
      }
    )

    it('returns 403 to a caller who may not read ledgers', async () => {
      const response = await get(registeredOnlyLedger(2026), asOperator())

      expect(response.statusCode).toBe(StatusCodes.FORBIDDEN)
    })
  })

  describe('GET R/accreditations/{year}/ledger', () => {
    it('serves the accreditation’s whole ledger, and no ids', async () => {
      await seedLedgerEvents(
        server.app.ledgerRepository,
        server.laggingStores,
        [buildLedgerEvent({ ...accreditedLedgerId, number: 1 })]
      )
      await seedLedgerEvents(
        server.app.ledgerRepository,
        server.laggingStores,
        [
          buildPrnCreatedEvent({
            ...accreditedLedgerId,
            number: 2,
            createdAt: new Date('2027-01-10T10:00:00.000Z'),
            payload: { prnId: 'prn-numbered', amount: 50 }
          }),
          buildPrnIssuedEvent({
            ...accreditedLedgerId,
            number: 3,
            createdAt: new Date('2027-01-11T10:00:00.000Z'),
            payload: {
              prnId: 'prn-numbered',
              amount: 50,
              prnNumber: 'ER26000123'
            }
          })
        ]
      )

      const response = await get(`${accreditationPath(2026)}/ledger`)

      expect(response.statusCode).toBe(StatusCodes.OK)
      expect(body(response)).toEqual({
        events: [
          {
            number: 1,
            kind: 'summary-log-submitted',
            createdAt: '2026-01-15T10:00:00.000Z',
            createdBy: { id: 'user-1', name: 'Test User' },
            balance: {
              opening: { total: 0, available: 0 },
              closing: { total: 100, available: 100 }
            },
            summaryLog: { id: 'log-1', creditTotal: 100 }
          },
          {
            number: 2,
            kind: 'prn-created',
            createdAt: '2027-01-10T10:00:00.000Z',
            createdBy: { id: 'user-1', name: 'Test User' },
            balance: {
              opening: { total: 100, available: 100 },
              closing: { total: 100, available: 50 }
            },
            prn: { id: 'prn-numbered', prnNumber: 'ER26000123', tonnage: 50 }
          },
          {
            number: 3,
            kind: 'prn-issued',
            createdAt: '2027-01-11T10:00:00.000Z',
            createdBy: { id: 'user-1', name: 'Test User' },
            balance: {
              opening: { total: 100, available: 50 },
              closing: { total: 50, available: 50 }
            },
            prn: { id: 'prn-numbered', prnNumber: 'ER26000123', tonnage: 50 }
          }
        ]
      })
    })

    it('serves the number of a note whose issue event was stored without one', async () => {
      const prnNumber = 'ER26000123'
      const payload = { prnId: 'prn-numbered', amount: 50 }
      server = await createTestServer({
        repositories: {
          organisationReadRepository: createInMemoryOrganisationReadRepository([
            organisation
          ]),
          packagingRecyclingNotesRepository:
            createInMemoryPackagingRecyclingNotesRepository(
              [
                createMockIssuedPrn({
                  id: payload.prnId,
                  prnNumber,
                  organisation: {
                    organisationNumber: accreditedLedgerId.organisationNumber,
                    name: 'A reprocessor'
                  },
                  registration: {
                    registrationNumber: accreditedLedgerId.registrationNumber
                  },
                  accreditation: buildAccreditationSnapshot({
                    accreditationNumber: ACCREDITATION_NUMBER
                  })
                })
              ],
              []
            ),
          ledgerRepository: createInMemoryLedgerRepository([
            buildPrnCreatedEvent({ ...accreditedLedgerId, number: 1, payload }),
            buildPrnIssuedEvent({ ...accreditedLedgerId, number: 2, payload })
          ])
        }
      })

      const response = await get(`${accreditationPath(2026)}/ledger`)

      expect(response.statusCode).toBe(StatusCodes.OK)
      expect(
        body(response).events.map(
          (/** @type {{ prn: { prnNumber: string } }} */ { prn }) =>
            prn.prnNumber
        )
      ).toEqual([prnNumber, prnNumber])
    })

    it('returns 404 for a year the registration holds no accreditation', async () => {
      const response = await get(`${accreditationPath(2027)}/ledger`)

      expect(response.statusCode).toBe(StatusCodes.NOT_FOUND)
    })

    it('returns 404 for a registered-only registration', async () => {
      const response = await get(
        `${registrations}/${REGISTERED_ONLY_NUMBER}/accreditations/2026/ledger`
      )

      expect(response.statusCode).toBe(StatusCodes.NOT_FOUND)
    })

    it('returns 422 for a year out of range', async () => {
      const response = await get(`${accreditationPath(2101)}/ledger`)

      expect(response.statusCode).toBe(StatusCodes.UNPROCESSABLE_ENTITY)
    })
  })

  describe('GET R/accreditations/{year}/waste-balance', () => {
    it('serves the accreditation’s balance', async () => {
      await seedLedgerEvents(
        server.app.ledgerRepository,
        server.laggingStores,
        [
          buildLedgerEvent({
            ...accreditedLedgerId,
            closingBalance: {
              amount: 120,
              availableAmount: 100,
              decemberAmount: 10,
              decemberAvailableAmount: 10
            }
          })
        ]
      )

      const response = await get(`${accreditationPath(2026)}/waste-balance`)

      expect(response.statusCode).toBe(StatusCodes.OK)
      expect(body(response)).toEqual({
        amount: 120,
        availableAmount: 100,
        decemberAmount: 10,
        decemberAvailableAmount: 10,
        decemberPartTonne: 0,
        nonDecemberAvailableAmount: 90
      })
    })

    it('serves the part of the December available amount below a whole tonne', async () => {
      await seedLedgerEvents(
        server.app.ledgerRepository,
        server.laggingStores,
        [
          buildLedgerEvent({
            ...accreditedLedgerId,
            closingBalance: {
              amount: 500.35,
              availableAmount: 500.35,
              decemberAmount: 120.25,
              decemberAvailableAmount: 120.25
            }
          })
        ]
      )

      const response = await get(`${accreditationPath(2026)}/waste-balance`)

      expect(body(response)).toEqual({
        amount: 500.35,
        availableAmount: 500.35,
        decemberAmount: 120.25,
        decemberAvailableAmount: 120.25,
        decemberPartTonne: 0.25,
        nonDecemberAvailableAmount: 380.1
      })
    })

    it('serves the number of the latest ledger event as a strong ETag', async () => {
      await seedLedgerEvents(
        server.app.ledgerRepository,
        server.laggingStores,
        [
          buildLedgerEvent({ ...accreditedLedgerId, number: 1 }),
          buildLedgerEvent({ ...accreditedLedgerId, number: 2 })
        ]
      )

      const response = await get(`${accreditationPath(2026)}/waste-balance`)

      expect(response.headers.etag).toBe('"2"')
      expect(response.headers['cache-control']).toContain('no-store')
    })

    it('serves ETag "0" for an accreditation with no ledger', async () => {
      const response = await get(`${accreditationPath(2026)}/waste-balance`)

      expect(response.headers.etag).toBe('"0"')
    })

    it('serves zeros for an accreditation with no ledger', async () => {
      const response = await get(`${accreditationPath(2026)}/waste-balance`)

      expect(body(response)).toEqual({ amount: 0, availableAmount: 0 })
    })

    it('serves a drained December pool as zero, not absent', async () => {
      await seedLedgerEvents(
        server.app.ledgerRepository,
        server.laggingStores,
        [
          buildLedgerEvent({
            ...accreditedLedgerId,
            closingBalance: {
              amount: 1000,
              availableAmount: 750,
              decemberAmount: 0,
              decemberAvailableAmount: 0
            }
          })
        ]
      )

      const response = await get(`${accreditationPath(2026)}/waste-balance`)

      expect(body(response)).toEqual({
        amount: 1000,
        availableAmount: 750,
        decemberAmount: 0,
        decemberAvailableAmount: 0,
        decemberPartTonne: 0,
        nonDecemberAvailableAmount: 750
      })
    })

    it('derives the non-December available amount without float error', async () => {
      await seedLedgerEvents(
        server.app.ledgerRepository,
        server.laggingStores,
        [
          buildLedgerEvent({
            ...accreditedLedgerId,
            closingBalance: {
              amount: 1000,
              availableAmount: 10.3,
              decemberAmount: 400,
              decemberAvailableAmount: 5.0
            }
          })
        ]
      )

      const response = await get(`${accreditationPath(2026)}/waste-balance`)

      expect(body(response).nonDecemberAvailableAmount).toBe(5.3)
    })

    it('returns 404 for a year the registration holds no accreditation', async () => {
      const response = await get(`${accreditationPath(2027)}/waste-balance`)

      expect(response.statusCode).toBe(StatusCodes.NOT_FOUND)
    })

    it('returns 404 for a registered-only registration', async () => {
      const response = await get(
        `${registrations}/${REGISTERED_ONLY_NUMBER}/accreditations/2026/waste-balance`
      )

      expect(response.statusCode).toBe(StatusCodes.NOT_FOUND)
    })

    it('returns 422 for a year out of range', async () => {
      const response = await get(`${accreditationPath(2101)}/waste-balance`)

      expect(response.statusCode).toBe(StatusCodes.UNPROCESSABLE_ENTITY)
    })
  })

  describe('GET /organisations/{organisationNumber}/waste-balances/{year}', () => {
    const wasteBalances = (year) =>
      `/organisations/${organisation.organisationNumber}/waste-balances/${year}`

    it('serves a balance for each accreditation in the year, keyed by accreditation number', async () => {
      await seedLedgerEvents(
        server.app.ledgerRepository,
        server.laggingStores,
        [buildLedgerEvent(accreditedLedgerId)]
      )
      await seedLedgerEvents(
        server.app.ledgerRepository,
        server.laggingStores,
        [
          buildLedgerEvent({
            ...numbered(EXPORTER_NUMBER, EXPORTER_ACCREDITATION_NUMBER),
            closingBalance: {
              amount: 120,
              availableAmount: 100,
              decemberAmount: 10,
              decemberAvailableAmount: 10
            }
          })
        ]
      )

      const response = await get(wasteBalances(2026))

      expect(response.statusCode).toBe(StatusCodes.OK)
      expect(body(response)).toEqual({
        [ACCREDITATION_NUMBER]: { amount: 100, availableAmount: 100 },
        [EXPORTER_ACCREDITATION_NUMBER]: {
          amount: 120,
          availableAmount: 100,
          decemberAmount: 10,
          decemberAvailableAmount: 10,
          decemberPartTonne: 0,
          nonDecemberAvailableAmount: 90
        }
      })
    })

    it('serves zeros for an accreditation with no ledger', async () => {
      const response = await get(wasteBalances(2026))

      expect(body(response)).toEqual({
        [ACCREDITATION_NUMBER]: { amount: 0, availableAmount: 0 },
        [EXPORTER_ACCREDITATION_NUMBER]: { amount: 0, availableAmount: 0 }
      })
    })

    it('serves none for a year with no accreditations', async () => {
      const response = await get(wasteBalances(2027))

      expect(response.statusCode).toBe(StatusCodes.OK)
      expect(body(response)).toEqual({})
    })

    it.each(['abc', '2101'])('returns 422 for the year "%s"', async (year) => {
      const response = await get(wasteBalances(year))

      expect(response.statusCode).toBe(StatusCodes.UNPROCESSABLE_ENTITY)
    })

    it('returns 404 for an unknown organisation number', async () => {
      const response = await get('/organisations/999999/waste-balances/2026')

      expect(response.statusCode).toBe(StatusCodes.NOT_FOUND)
    })
  })
})

describe('an accreditation held outside re-ex, with no database id', () => {
  setupAuthContext()

  const EXTERNAL_ACCREDITATION_NUMBER =
    toAccreditationNumber('A27ER5001180200PL')
  const externalLedgerId = {
    organisationNumber: organisation.organisationNumber,
    registrationNumber: toRegistrationNumber(REPROCESSOR_NUMBER),
    accreditationNumber: EXTERNAL_ACCREDITATION_NUMBER,
    year: toYear(2027)
  }

  /** @type {Awaited<ReturnType<typeof createTestServer>>} */
  let server

  beforeEach(async () => {
    server = await createTestServer({
      repositories: {
        organisationReadRepository: createInMemoryOrganisationReadRepository([
          buildReadOrganisation({
            organisationNumber: organisation.organisationNumber,
            registrations: {
              [REPROCESSOR_NUMBER]: buildReadReprocessorRegistration({
                accreditations: accreditationsByYear(
                  buildReadAccreditation({
                    accreditationNumber: ACCREDITATION_NUMBER
                  }),
                  buildReadAccreditation({
                    year: toYear(2027),
                    accreditationNumber: EXTERNAL_ACCREDITATION_NUMBER,
                    status: {
                      current: 'approved',
                      lastUpdatedAt: '2027-01-01T00:00:00.000Z',
                      timeline: [
                        { status: 'approved', at: '2027-01-01T00:00:00.000Z' }
                      ]
                    }
                  })
                )
              })
            }
          })
        ])
      }
    })
    await seedLedgerEvents(server.app.ledgerRepository, server.laggingStores, [
      buildLedgerEvent({
        ...externalLedgerId,
        number: 1,
        createdAt: new Date('2027-02-01T10:00:00.000Z'),
        payload: { summaryLogId: 'file-2027', creditTotal: 40 },
        closingBalance: { amount: 40, availableAmount: 40 }
      })
    ])
  })

  /** @param {string} url */
  const get = (url) =>
    server.inject({ method: 'GET', url, ...asServiceMaintainer() })

  const externalPath = `/organisations/${organisation.organisationNumber}/registrations/${REPROCESSOR_NUMBER}/accreditations/2027`

  it('serves its ledger', async () => {
    const response = await get(`${externalPath}/ledger`)

    expect(response.statusCode).toBe(StatusCodes.OK)
    expect(body(response).events.map((event) => event.summaryLog.id)).toEqual([
      'file-2027'
    ])
  })

  it('serves its balance', async () => {
    const response = await get(`${externalPath}/waste-balance`)

    expect(response.statusCode).toBe(StatusCodes.OK)
    expect(body(response)).toEqual({ amount: 40, availableAmount: 40 })
  })

  it('serves its balance among the organisation’s balances for the year', async () => {
    const response = await get(
      `/organisations/${organisation.organisationNumber}/waste-balances/2027`
    )

    expect(response.statusCode).toBe(StatusCodes.OK)
    expect(body(response)).toEqual({
      [EXTERNAL_ACCREDITATION_NUMBER]: { amount: 40, availableAmount: 40 }
    })
  })
})

/**
 * A server holding the default operator's active organisation and another
 * operator's, with the accreditation path of each.
 */
const buildAccessServer = async () => {
  const organisationsRepositoryFactory = createInMemoryOrganisationsRepository(
    []
  )
  const repository = organisationsRepositoryFactory()
  /** @param {{ organisationNumber: OrganisationNumber }} org */
  const accreditationOf = ({ organisationNumber }) =>
    `/organisations/${organisationNumber}/registrations/REG${organisationNumber}/accreditations/${new Date().getUTCFullYear()}`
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
  const own = accreditationOf(ownOrganisation)
  const other = accreditationOf(otherOrganisation)
  const server = await createTestServer({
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
  return { server, own, other }
}

/**
 * Who may read an accreditation's ledger, over real tokens: injected
 * credentials can't show which scopes a caller earns. An operator earns no
 * ledger scope, even for their own active organisation, which holds them
 * `organisation.read` - so the ledger scope is required, not merely accepted.
 */
describe('GET R/accreditations/{year}/ledger access control', () => {
  setupAuthContext()

  /** @type {Awaited<ReturnType<typeof createTestServer>>} */
  let server
  /** @type {string} */
  let ownLedger
  /** @type {string} */
  let otherLedger

  beforeAll(async () => {
    const access = await buildAccessServer()
    server = access.server
    ownLedger = `${access.own}/ledger`
    otherLedger = `${access.other}/ledger`
  })

  /**
   * @param {string} token
   * @param {string} [url]
   */
  const getWithToken = (token, url = ownLedger) =>
    server.inject({
      method: 'GET',
      url,
      headers: { Authorization: `Bearer ${token}` }
    })

  it.each([
    ['a regulator standard user', entraIdMockAuthTokens.regulatorToken],
    ['a service maintainer', entraIdMockAuthTokens.validToken],
    [
      'a read-only service maintainer',
      entraIdMockAuthTokens.readOnlyMaintainerToken
    ],
    ['the support tier', entraIdMockAuthTokens.supportToken]
  ])('returns 200 for %s', async (_who, token) => {
    const response = await getWithToken(token)

    expect(response.statusCode).toBe(StatusCodes.OK)
  })

  it('returns 403 for an operator reading their own organisation', async () => {
    const response = await getWithToken(defraIdMockAuthTokens.validToken)

    expect(response.statusCode).toBe(StatusCodes.FORBIDDEN)
  })

  it('returns 403 for an operator reading another organisation', async () => {
    const response = await getWithToken(
      defraIdMockAuthTokens.validToken,
      otherLedger
    )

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
    const response = await server.inject({ method: 'GET', url: ownLedger })

    expect(response.statusCode).toBe(StatusCodes.UNAUTHORIZED)
  })
})

/**
 * Who may read an accreditation's waste balance, over real tokens. Unlike the
 * ledger, an operator may read their own organisation's balance.
 */
describe('GET R/accreditations/{year}/waste-balance access control', () => {
  setupAuthContext()

  /** @type {Awaited<ReturnType<typeof createTestServer>>} */
  let server
  /** @type {string} */
  let ownBalance
  /** @type {string} */
  let otherBalance

  beforeAll(async () => {
    const access = await buildAccessServer()
    server = access.server
    ownBalance = `${access.own}/waste-balance`
    otherBalance = `${access.other}/waste-balance`
  })

  /**
   * @param {string} token
   * @param {string} [url]
   */
  const getWithToken = (token, url = ownBalance) =>
    server.inject({
      method: 'GET',
      url,
      headers: { Authorization: `Bearer ${token}` }
    })

  it.each([
    [
      'an operator reading their own organisation',
      defraIdMockAuthTokens.validToken
    ],
    ['a regulator standard user', entraIdMockAuthTokens.regulatorToken],
    ['a service maintainer', entraIdMockAuthTokens.validToken]
  ])('returns 200 for %s', async (_who, token) => {
    const response = await getWithToken(token)

    expect(response.statusCode).toBe(StatusCodes.OK)
  })

  it('returns 403 for an operator reading another organisation', async () => {
    const response = await getWithToken(
      defraIdMockAuthTokens.validToken,
      otherBalance
    )

    expect(response.statusCode).toBe(StatusCodes.FORBIDDEN)
  })

  it('returns 401 when not authenticated', async () => {
    const response = await server.inject({ method: 'GET', url: ownBalance })

    expect(response.statusCode).toBe(StatusCodes.UNAUTHORIZED)
  })
})

describe('GET R/accreditations/{year}/ledger response validation', () => {
  setupAuthContext()

  it('refuses to serve an event its response schema does not allow', async () => {
    // No adapter stores an event whose kind and payload disagree; this one
    // reaches the schema as a note-kind event carrying a summary log.
    const ledgerRepository = {
      ...createInMemoryLedgerRepository()(),
      findAllInLedger: async () => ({
        version: 1,
        value: [
          {
            id: 'stored-event-1',
            ...accreditedLedgerId,
            number: 1,
            kind: LEDGER_EVENT_KIND.PRN_ISSUED,
            payload: { summaryLogId: 'log-1', creditTotal: 100 },
            openingBalance: { amount: 0, availableAmount: 0 },
            closingBalance: { amount: 100, availableAmount: 100 },
            createdAt: new Date('2026-01-15T10:00:00.000Z'),
            createdBy: { id: 'user-1' }
          }
        ]
      })
    }
    const server = await createTestServer({
      repositories: {
        organisationReadRepository: createInMemoryOrganisationReadRepository([
          organisation
        ]),
        ledgerRepository
      }
    })

    const response = await server.inject({
      method: 'GET',
      url: `${accreditationPath(2026)}/ledger`,
      ...asServiceMaintainer()
    })

    expect(response.statusCode).toBe(StatusCodes.INTERNAL_SERVER_ERROR)
  })
})
