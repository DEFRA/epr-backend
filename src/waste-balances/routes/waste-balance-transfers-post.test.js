import { StatusCodes } from 'http-status-codes'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { JSON_API_MEDIA_TYPE } from '#common/helpers/json-api.js'
import { toYear } from '#common/helpers/dates/year.js'
import {
  toAccreditationNumber,
  toRegistrationNumber
} from '#domain/organisations/numbers.js'
import {
  accreditationsByYear,
  buildReadAccreditation,
  buildReadApprovedOrganisation,
  buildReadOrganisation,
  buildReadReprocessorRegistration,
  createInMemoryOrganisationReadRepository
} from '#organisation-read-model/test-support.js'
import { createOrganisationBuilders } from '#repositories/organisations/contract/test-data.js'
import { createInMemoryOrganisationsRepository } from '#repositories/organisations/inmemory.js'
import { createTestServer } from '#test/create-test-server.js'
import { asOperator, asServiceMaintainer } from '#test/inject-auth.js'
import { jsonApiBodyOf } from '#test/json-api-route-tests.js'
import { createActiveOrgBuilder } from '#vite/helpers/build-active-org.js'
import {
  COMPANY_2_ID,
  defraIdMockAuthTokens
} from '#vite/helpers/create-defra-id-test-tokens.js'
import { setupAuthContext } from '#vite/helpers/setup-auth-mocking.js'
import { LedgerSlotConflictError } from '#waste-balances/repository/ledger-port.js'
import {
  buildLedgerEvent,
  seedLedgerEvents
} from '#waste-balances/repository/ledger-test-helpers.js'

/** @import { OrganisationNumber } from '#domain/organisations/numbers.js' */

const mockRecordWasteBalanceTransferred = vi.fn()

vi.mock('#waste-balances/application/metrics.js', () => ({
  recordWasteBalanceTransferred: (...args) =>
    mockRecordWasteBalanceTransferred(...args)
}))

const APPROVED_NUMBER = toRegistrationNumber('R26ER5001180091PL')
const SUSPENDED_NUMBER = toRegistrationNumber('R26ER5001180092PL')
const CANCELLED_NUMBER = toRegistrationNumber('R26ER5001180093PL')
const OUTPUT_NUMBER = toRegistrationNumber('R26ER5001180094PL')
const REGISTERED_ONLY_NUMBER = toRegistrationNumber('R26ER5001180095PL')

const APPROVED_ACCREDITATION = toAccreditationNumber('A26ER5001180091PL')
const OUTPUT_ACCREDITATION = toAccreditationNumber('A26ER5001180094PL')

/** @param {'suspended' | 'cancelled'} current */
const statusOf = (current) => ({
  current,
  lastUpdatedAt: '2026-09-01T00:00:00.000Z',
  timeline: [
    { status: 'approved', at: '2026-07-01T00:00:00.000Z' },
    { status: current, at: '2026-09-01T00:00:00.000Z' }
  ]
})

/** @param {object} [accreditation] */
const reprocessorWith = (accreditation = {}, registration = {}) =>
  buildReadReprocessorRegistration({
    accreditations: accreditationsByYear(buildReadAccreditation(accreditation)),
    ...registration
  })

const organisation = buildReadOrganisation({
  registrations: {
    [APPROVED_NUMBER]: reprocessorWith({
      accreditationNumber: APPROVED_ACCREDITATION
    }),
    [SUSPENDED_NUMBER]: reprocessorWith({ status: statusOf('suspended') }),
    [CANCELLED_NUMBER]: reprocessorWith({ status: statusOf('cancelled') }),
    [OUTPUT_NUMBER]: reprocessorWith(
      { accreditationNumber: OUTPUT_ACCREDITATION },
      { reprocessingType: 'output' }
    ),
    [REGISTERED_ONLY_NUMBER]: buildReadReprocessorRegistration()
  }
})

const { organisationNumber } = organisation

/**
 * @param {string} registrationNumber
 * @param {number} [year]
 */
const accreditationPath = (registrationNumber, year = 2026) =>
  `/organisations/${organisationNumber}/registrations/${registrationNumber}/accreditations/${year}`

const transfersPath = (registrationNumber = APPROVED_NUMBER, year = 2026) =>
  `${accreditationPath(registrationNumber, year)}/waste-balance-transfers`

const balanceWithDecemberPartTonne = {
  amount: 500.35,
  availableAmount: 500.35,
  decemberAmount: 120.25,
  decemberAvailableAmount: 120.25
}

/** @param {object} [attributes] */
const transferDocument = (attributes = {}, data = {}) => ({
  data: {
    type: 'wasteBalanceTransfers',
    attributes: { kind: 'decemberPartTonne', tonnage: 0.25, ...attributes },
    ...data
  }
})

describe('POST R/accreditations/{year}/waste-balance-transfers', () => {
  setupAuthContext()

  /** @type {Awaited<ReturnType<typeof createTestServer>>} */
  let server

  /** @param {object} [repositories] */
  const startServer = async (repositories = {}) => {
    server = await createTestServer({
      repositories: {
        organisationReadRepository: createInMemoryOrganisationReadRepository([
          organisation
        ]),
        ...repositories
      }
    })
  }

  /**
   * @param {string} registrationNumber
   * @param {string} accreditationNumber
   * @param {import('#waste-balances/index.js').LedgerBalanceSnapshot} closingBalance
   */
  const seedBalance = (
    registrationNumber,
    accreditationNumber,
    closingBalance
  ) =>
    seedLedgerEvents(server.app.ledgerRepository, server.laggingStores, [
      buildLedgerEvent({
        organisationNumber,
        registrationNumber,
        accreditationNumber,
        year: toYear(2026),
        payload: { summaryLogId: 'log-1', creditTotal: closingBalance.amount },
        closingBalance
      })
    ])

  /**
   * @param {{
   *   url?: string,
   *   payload?: object,
   *   ifMatch?: string | null,
   *   headers?: Record<string, string>,
   *   auth?: object
   * }} [request]
   */
  const post = ({
    url = transfersPath(),
    payload = transferDocument(),
    ifMatch = '"1"',
    headers = {},
    auth = asOperator({ name: 'Jo Sample' })
  } = {}) =>
    server.inject({
      method: 'POST',
      url,
      headers: {
        'content-type': JSON_API_MEDIA_TYPE,
        ...(ifMatch !== null && { 'if-match': ifMatch }),
        ...headers
      },
      payload,
      ...auth
    })

  /** @param {string} url */
  const get = (url) =>
    server.inject({ method: 'GET', url, ...asServiceMaintainer() })

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-22T10:00:00.000Z'))
    mockRecordWasteBalanceTransferred.mockReset()
    await startServer()
    await seedBalance(
      APPROVED_NUMBER,
      APPROVED_ACCREDITATION,
      balanceWithDecemberPartTonne
    )
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  describe('transferring the December part-tonne', () => {
    it('answers 201 with the transfer and where it lives', async () => {
      const response = await post()

      const self = `${transfersPath()}/2`
      expect(response.statusCode).toBe(StatusCodes.CREATED)
      expect(response.headers.location).toBe(self)
      expect(response.headers.etag).toBeUndefined()
      expect(jsonApiBodyOf(response)).toEqual({
        data: {
          type: 'wasteBalanceTransfers',
          id: `${organisationNumber}/${APPROVED_NUMBER}/2026/2`,
          attributes: {
            kind: 'decemberPartTonne',
            tonnage: 0.25,
            from: 'december',
            to: 'nonDecember',
            transferredAt: '2026-12-22T10:00:00.000Z'
          },
          relationships: {
            accreditation: {
              data: {
                type: 'accreditations',
                id: `${organisationNumber}/${APPROVED_NUMBER}/2026`
              }
            }
          },
          links: { self }
        },
        links: { self }
      })
    })

    it('leaves the December balance whole and the total unchanged', async () => {
      await post()
      await server.laggingStores.settled()

      const response = await get(
        `${accreditationPath(APPROVED_NUMBER)}/waste-balance`
      )

      expect(response.headers.etag).toBe('"2"')
      expect(JSON.parse(response.payload)).toEqual({
        amount: 500.35,
        availableAmount: 500.35,
        decemberAmount: 120,
        decemberAvailableAmount: 120,
        decemberPartTonne: 0,
        nonDecemberAvailableAmount: 380.35
      })
    })

    it('records the transfer on the ledger with who made it', async () => {
      await post()
      await server.laggingStores.settled()

      const response = await get(`${accreditationPath(APPROVED_NUMBER)}/ledger`)

      expect(JSON.parse(response.payload).events[1]).toEqual({
        number: 2,
        kind: 'waste-balance-transferred',
        createdAt: '2026-12-22T10:00:00.000Z',
        createdBy: {
          id: 'test-user-id',
          name: 'Jo Sample',
          email: 'test@example.com'
        },
        balance: {
          opening: {
            total: 500.35,
            available: 500.35,
            decemberTotal: 120.25,
            decemberAvailable: 120.25
          },
          closing: {
            total: 500.35,
            available: 500.35,
            decemberTotal: 120,
            decemberAvailable: 120
          }
        },
        transfer: {
          kind: 'decemberPartTonne',
          tonnage: 0.25,
          from: 'december',
          to: 'nonDecember'
        }
      })
    })

    it('logs the transfer with its id and the accreditation it moved', async () => {
      await post()

      expect(server.loggerMocks.info).toHaveBeenCalledWith(
        expect.objectContaining({
          message: `Waste balance transferred: id=${organisationNumber}/${APPROVED_NUMBER}/2026/2 organisationNumber=${organisationNumber} registrationNumber=${APPROVED_NUMBER} accreditationNumber=${APPROVED_ACCREDITATION} year=2026 kind=decemberPartTonne tonnage=0.25 from=december to=nonDecember`,
          event: expect.objectContaining({
            action: 'request_success',
            reference: APPROVED_ACCREDITATION
          })
        })
      )
    })

    it('records the tonnage transferred', async () => {
      await post()

      expect(mockRecordWasteBalanceTransferred).toHaveBeenCalledWith(0.25)
    })

    it('records nothing when the transfer is refused', async () => {
      await post({ ifMatch: '"0"' })

      expect(mockRecordWasteBalanceTransferred).not.toHaveBeenCalled()
    })
  })

  describe('the version it is based on', () => {
    it('refuses a second transfer of the same part-tonne', async () => {
      await post()
      await server.laggingStores.settled()

      const response = await post({ ifMatch: '"2"' })

      expect(response.statusCode).toBe(StatusCodes.CONFLICT)
      expect(jsonApiBodyOf(response).errors).toEqual([
        {
          status: '409',
          code: 'nothing-to-transfer',
          title: 'The waste balance holds nothing this kind of transfer moves'
        }
      ])
    })

    it('answers 412 when If-Match names an earlier balance', async () => {
      await post()
      await server.laggingStores.settled()

      const response = await post()

      expect(response.statusCode).toBe(StatusCodes.PRECONDITION_FAILED)
      expect(jsonApiBodyOf(response).errors).toEqual([
        {
          status: '412',
          code: 'precondition-failed',
          title:
            'The waste balance has changed since the transfer was based on it'
        }
      ])
    })

    it('answers 412 for If-Match naming a version the ledger never reached, appending nothing', async () => {
      const response = await post({ ifMatch: '"9"' })

      expect(response.statusCode).toBe(StatusCodes.PRECONDITION_FAILED)
      expect(jsonApiBodyOf(response).errors).toEqual([
        expect.objectContaining({ status: '412', code: 'precondition-failed' })
      ])
      await server.laggingStores.settled()
      const ledger = await get(`${accreditationPath(APPROVED_NUMBER)}/ledger`)
      expect(JSON.parse(ledger.payload).events).toHaveLength(1)
    })

    it('answers 428 without If-Match', async () => {
      const response = await post({ ifMatch: null })

      expect(response.statusCode).toBe(StatusCodes.PRECONDITION_REQUIRED)
      expect(jsonApiBodyOf(response).errors).toEqual([
        expect.objectContaining({
          status: '428',
          code: 'precondition-required'
        })
      ])
    })

    it.each(['1', 'W/"1"', '"one"', '*'])(
      'answers 400 for If-Match %s, which is not a balance version',
      async (ifMatch) => {
        const response = await post({ ifMatch })

        expect(response.statusCode).toBe(StatusCodes.BAD_REQUEST)
        expect(jsonApiBodyOf(response).errors).toEqual([
          expect.objectContaining({ status: '400', code: 'invalid-value' })
        ])
      }
    )

    it('answers 422 when the tonnage is not the part-tonne at that version', async () => {
      const response = await post({
        payload: transferDocument({ tonnage: 0.26 })
      })

      expect(response.statusCode).toBe(StatusCodes.UNPROCESSABLE_ENTITY)
      expect(jsonApiBodyOf(response).errors).toEqual([
        {
          status: '422',
          code: 'part-tonne-mismatch',
          title:
            'The tonnage is not the part-tonne of the December waste balance',
          source: { pointer: '/data/attributes/tonnage' },
          meta: { amount: 0.25 }
        }
      ])
    })

    it('answers 409 waste-balance-changed when another write takes the slot', async () => {
      await startServer({
        wasteBalanceService: {
          readBalanceForUpdate: async () => ({
            balance: balanceWithDecemberPartTonne,
            head: 1,
            append: async () => {
              throw new LedgerSlotConflictError({
                organisationNumber,
                registrationNumber: APPROVED_NUMBER,
                accreditationNumber: APPROVED_ACCREDITATION,
                year: toYear(2026),
                number: 2
              })
            }
          })
        }
      })

      const response = await post()

      expect(response.statusCode).toBe(StatusCodes.CONFLICT)
      expect(jsonApiBodyOf(response).errors).toEqual([
        {
          status: '409',
          code: 'waste-balance-changed',
          title: 'The waste balance changed while the transfer was made'
        }
      ])
    })

    it('answers 500 for any other failure to append', async () => {
      await startServer({
        wasteBalanceService: {
          readBalanceForUpdate: async () => ({
            balance: balanceWithDecemberPartTonne,
            head: 1,
            append: async () => {
              throw new Error('store unavailable')
            }
          })
        }
      })

      const response = await post()

      expect(response.statusCode).toBe(StatusCodes.INTERNAL_SERVER_ERROR)
    })
  })

  describe('the December waste window', () => {
    it.each([
      ['the day before it opens', '2026-11-30T23:59:59.999Z', 'notStarted'],
      ['23:30 on its last day', '2027-01-31T23:30:00.000Z', 'deadlinePassed']
    ])('refuses a transfer on %s', async (_when, now, reason) => {
      vi.setSystemTime(new Date(now))

      const response = await post()

      expect(response.statusCode).toBe(StatusCodes.CONFLICT)
      expect(jsonApiBodyOf(response).errors).toEqual([
        {
          status: '409',
          code: 'waste-balance-transfers-closed',
          title:
            'A waste balance can only be transferred within the December waste window',
          meta: {
            reason,
            period: {
              from: '2026-12-01',
              to: '2027-01-31',
              closesAt: '2027-01-31T23:30:00.000Z'
            }
          }
        }
      ])
    })

    it.each([
      ['the day it opens', '2026-12-01T00:00:00.000Z'],
      ['its last minute', '2027-01-31T23:29:00.000Z']
    ])('accepts a transfer on %s', async (_when, now) => {
      vi.setSystemTime(new Date(now))

      const response = await post()

      expect(response.statusCode).toBe(StatusCodes.CREATED)
    })
  })

  describe('the accreditation', () => {
    it.each([
      ['suspended', SUSPENDED_NUMBER],
      ['cancelled', CANCELLED_NUMBER]
    ])('refuses a transfer for a %s accreditation', async (_status, number) => {
      const response = await post({ url: transfersPath(number) })

      expect(response.statusCode).toBe(StatusCodes.FORBIDDEN)
      expect(jsonApiBodyOf(response).errors).toEqual([
        {
          status: '403',
          code: 'accreditation-not-approved',
          title: 'Only an approved accreditation can transfer its waste balance'
        }
      ])
    })

    it('refuses a transfer for a reprocessor on output, which has no December balance', async () => {
      await seedBalance(OUTPUT_NUMBER, OUTPUT_ACCREDITATION, {
        amount: 500.35,
        availableAmount: 500.35
      })

      const response = await post({ url: transfersPath(OUTPUT_NUMBER) })

      expect(response.statusCode).toBe(StatusCodes.CONFLICT)
      expect(jsonApiBodyOf(response).errors[0].code).toBe('nothing-to-transfer')
    })

    it('refuses a transfer from an empty ledger based on version 0', async () => {
      await startServer()

      const response = await post({ ifMatch: '"0"' })

      expect(response.statusCode).toBe(StatusCodes.CONFLICT)
      expect(jsonApiBodyOf(response).errors[0].code).toBe('nothing-to-transfer')
    })

    it.each([
      ['a registered-only registration', transfersPath(REGISTERED_ONLY_NUMBER)],
      [
        'a year it holds no accreditation in',
        transfersPath(APPROVED_NUMBER, 2027)
      ]
    ])('answers 404 for %s', async (_case, url) => {
      const response = await post({ url })

      expect(response.statusCode).toBe(StatusCodes.NOT_FOUND)
      expect(jsonApiBodyOf(response).errors[0].code).toBe('not-found')
    })
  })

  describe('the order of refusals', () => {
    it('refuses a suspended accreditation before a closed window', async () => {
      vi.setSystemTime(new Date('2027-02-01T00:00:00.000Z'))

      const response = await post({ url: transfersPath(SUSPENDED_NUMBER) })

      expect(jsonApiBodyOf(response).errors[0].code).toBe(
        'accreditation-not-approved'
      )
    })

    it('refuses a closed window before a stale version', async () => {
      vi.setSystemTime(new Date('2027-02-01T00:00:00.000Z'))

      const response = await post({ ifMatch: '"0"' })

      expect(jsonApiBodyOf(response).errors[0].code).toBe(
        'waste-balance-transfers-closed'
      )
    })

    it('refuses a stale version before a tonnage that is not the part-tonne', async () => {
      const response = await post({
        ifMatch: '"0"',
        payload: transferDocument({ tonnage: 0.26 })
      })

      expect(jsonApiBodyOf(response).errors[0].code).toBe('precondition-failed')
    })

    it('refuses a missing If-Match before an invalid document', async () => {
      const response = await post({
        ifMatch: null,
        payload: transferDocument({ kind: 'everything' })
      })

      expect(response.statusCode).toBe(StatusCodes.PRECONDITION_REQUIRED)
    })
  })

  describe('the request document', () => {
    it('refuses a transfer kind it does not allow', async () => {
      const response = await post({
        payload: transferDocument({ kind: 'decemberWholeTonnes' })
      })

      expect(response.statusCode).toBe(StatusCodes.BAD_REQUEST)
      expect(jsonApiBodyOf(response).errors).toEqual([
        expect.objectContaining({
          code: 'invalid-value',
          source: { pointer: '/data/attributes/kind' }
        })
      ])
    })

    it.each([0, -0.25])('refuses a tonnage of %s', async (tonnage) => {
      const response = await post({ payload: transferDocument({ tonnage }) })

      expect(response.statusCode).toBe(StatusCodes.BAD_REQUEST)
      expect(jsonApiBodyOf(response).errors).toEqual([
        expect.objectContaining({
          code: 'invalid-value',
          source: { pointer: '/data/attributes/tonnage' }
        })
      ])
    })

    it('refuses a request that sets what the transfer moves between', async () => {
      const response = await post({
        payload: transferDocument({ from: 'nonDecember', to: 'december' })
      })

      expect(response.statusCode).toBe(StatusCodes.FORBIDDEN)
      expect(jsonApiBodyOf(response).errors).toEqual(
        ['from', 'to'].map((name) => ({
          status: '403',
          code: 'read-only-attribute',
          title: 'A client cannot set this attribute',
          source: { pointer: `/data/attributes/${name}` }
        }))
      )
    })

    it('refuses a client-set id', async () => {
      const response = await post({
        payload: transferDocument({}, { id: 'my-transfer' })
      })

      expect(response.statusCode).toBe(StatusCodes.FORBIDDEN)
      expect(jsonApiBodyOf(response).errors).toEqual([
        {
          status: '403',
          code: 'client-generated-id',
          title: 'The server gives a transfer its id',
          source: { pointer: '/data/id' }
        }
      ])
    })

    it.each([
      ['an otherwise valid document', transferDocument({}, { type: 'prns' })],
      [
        'an otherwise invalid document',
        transferDocument({ kind: 'everything' }, { type: 'prns' })
      ]
    ])(
      'refuses a resource that is not a transfer in %s',
      async (_case, payload) => {
        const response = await post({ payload })

        expect(response.statusCode).toBe(StatusCodes.CONFLICT)
        expect(jsonApiBodyOf(response).errors).toEqual([
          {
            status: '409',
            code: 'type-mismatch',
            title: "The resource's type must be wasteBalanceTransfers",
            source: { pointer: '/data/type' }
          }
        ])
      }
    )

    it('refuses a document with no resource', async () => {
      const response = await post({ payload: { meta: {} } })

      expect(response.statusCode).toBe(StatusCodes.BAD_REQUEST)
      expect(jsonApiBodyOf(response).errors[0].code).toBe('invalid-value')
    })

    it('refuses a query parameter', async () => {
      const response = await post({ url: `${transfersPath()}?include=ledger` })

      expect(response.statusCode).toBe(StatusCodes.BAD_REQUEST)
      expect(jsonApiBodyOf(response).errors[0].code).toBe(
        'unsupported-parameter'
      )
    })

    it('refuses a path that does not name an accreditation', async () => {
      const response = await post({ url: transfersPath(APPROVED_NUMBER, 2101) })

      expect(response.statusCode).toBe(StatusCodes.BAD_REQUEST)
      expect(jsonApiBodyOf(response).errors[0].code).toBe('invalid-path')
    })

    it('refuses a body that is not JSON:API', async () => {
      const response = await post({
        headers: { 'content-type': 'application/json' }
      })

      expect(response.statusCode).toBe(StatusCodes.UNSUPPORTED_MEDIA_TYPE)
    })

    it('refuses a JSON:API body with a media type parameter', async () => {
      const response = await post({
        headers: { 'content-type': `${JSON_API_MEDIA_TYPE}; charset=utf-8` }
      })

      expect(response.statusCode).toBe(StatusCodes.UNSUPPORTED_MEDIA_TYPE)
      expect(jsonApiBodyOf(response).errors[0].code).toBe(
        'unsupported-media-type-parameter'
      )
    })
  })

  describe('who can call it', () => {
    it('refuses a user who cannot write to the organisation', async () => {
      const response = await post({ auth: asServiceMaintainer() })

      expect(response.statusCode).toBe(StatusCodes.FORBIDDEN)
      expect(jsonApiBodyOf(response).errors[0].code).toBe('forbidden')
    })

    it('refuses an unauthenticated request', async () => {
      const response = await post({ auth: {} })

      expect(response.statusCode).toBe(StatusCodes.UNAUTHORIZED)
      expect(jsonApiBodyOf(response).errors[0].code).toBe('unauthorized')
    })
  })
})

/**
 * Who may transfer, over real tokens: injected credentials can't show which
 * organisations a caller may write to.
 */
describe('POST a waste balance transfer access control', () => {
  setupAuthContext()

  const buildActiveOrg = createActiveOrgBuilder(createOrganisationBuilders())

  /** @type {Awaited<ReturnType<typeof createTestServer>>} */
  let server
  /** @type {{ organisationNumber: OrganisationNumber }} */
  let ownOrganisation
  /** @type {{ organisationNumber: OrganisationNumber }} */
  let otherOrganisation

  /** @param {{ organisationNumber: OrganisationNumber }} org */
  const ledgerIdOf = ({ organisationNumber }) => ({
    organisationNumber,
    registrationNumber: toRegistrationNumber(`REG${organisationNumber}`),
    accreditationNumber: toAccreditationNumber(`ACC${organisationNumber}`),
    year: toYear(2026)
  })

  /** @param {{ organisationNumber: OrganisationNumber }} org */
  const transfersOf = ({ organisationNumber }) =>
    `/organisations/${organisationNumber}/registrations/REG${organisationNumber}/accreditations/2026/waste-balance-transfers`

  /** @param {{ organisationNumber: OrganisationNumber }} org */
  const seedPartTonne = (org) =>
    seedLedgerEvents(server.app.ledgerRepository, server.laggingStores, [
      buildLedgerEvent({
        ...ledgerIdOf(org),
        payload: { summaryLogId: 'log-1', creditTotal: 500.35 },
        closingBalance: balanceWithDecemberPartTonne
      })
    ])

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-22T10:00:00.000Z'))
    const organisationsRepositoryFactory =
      createInMemoryOrganisationsRepository([])
    const repository = organisationsRepositoryFactory()
    ownOrganisation = await buildActiveOrg(repository)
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
        organisationAdministrationRepository: organisationsRepositoryFactory,
        organisationReadRepository: createInMemoryOrganisationReadRepository(
          [ownOrganisation, otherOrganisation].map(({ organisationNumber }) =>
            buildReadApprovedOrganisation({ organisationNumber, year: 2026 })
          )
        )
      }
    })
    await seedPartTonne(ownOrganisation)
    await seedPartTonne(otherOrganisation)
  })

  afterEach(async () => {
    await server.stop()
    vi.useRealTimers()
  })

  /** @param {string} url */
  const postWithToken = (url) =>
    server.inject({
      method: 'POST',
      url,
      headers: {
        authorization: `Bearer ${defraIdMockAuthTokens.validToken}`,
        'content-type': JSON_API_MEDIA_TYPE,
        'if-match': '"1"'
      },
      payload: transferDocument()
    })

  it('transfers for an operator of their own organisation', async () => {
    const response = await postWithToken(transfersOf(ownOrganisation))

    expect(response.statusCode).toBe(StatusCodes.CREATED)
  })

  it('refuses an operator of another organisation, transferring nothing', async () => {
    const response = await postWithToken(transfersOf(otherOrganisation))

    expect(response.statusCode).toBe(StatusCodes.FORBIDDEN)
    await server.laggingStores.settled()
    const { value: events } = await server.app.ledgerRepository.findAllInLedger(
      ledgerIdOf(otherOrganisation)
    )
    expect(events).toHaveLength(1)
  })
})
