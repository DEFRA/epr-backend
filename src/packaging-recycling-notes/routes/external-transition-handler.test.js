import {
  PRN_YEAR,
  buildAccreditationSnapshot
} from '#packaging-recycling-notes/repository/contract/test-data.js'
import { toYear } from '#common/helpers/dates/year.js'
import { StatusCodes } from 'http-status-codes'
import { randomUUID } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  PRN_ACTOR,
  PRN_STATUS,
  UnauthorisedTransitionError
} from '#packaging-recycling-notes/domain/model.js'
import { LEDGER_EVENT_KIND } from '#waste-balances/repository/ledger-schema.js'
import { config } from '#root/config.js'
import { createLaggingStores } from '#common/helpers/lagging-store.js'
import { createInMemoryPackagingRecyclingNotesRepository } from '#packaging-recycling-notes/repository/inmemory.js'
import {
  buildLedgerEvent,
  createInMemoryLedgerRepository
} from '#waste-balances/test-support.js'
import { LedgerSlotConflictError } from '#waste-balances/repository/ledger-port.js'
import {
  toAccreditationNumber,
  toOrganisationNumber,
  toRegistrationNumber
} from '#domain/organisations/numbers.js'
import { createTestServer } from '#test/create-test-server.js'
import { partialMock } from '#test/type-helpers.js'
import {
  setupAuthContext,
  cognitoJwksUrl
} from '#vite/helpers/setup-auth-mocking.js'
import { generateExternalApiToken } from '#vite/helpers/create-cognito-test-tokens.js'
import { mapTransitionError } from './external-transition-handler.js'
import { createOrganisationBuilders } from '#repositories/organisations/contract/test-data.js'

/**
 * @import { PackagingRecyclingNote, PrnStatus } from '#packaging-recycling-notes/domain/model.js'
 * @import { LedgerEvent, LedgerEventKind } from '#waste-balances/repository/ledger-schema.js'
 */

const mockCdpAuditing = vi.fn()

vi.mock('@defra/cdp-auditing', () => ({
  audit: (...args) => mockCdpAuditing(...args)
}))

const REG_ID = 'reg-789'
const ACC_ID = 'acc-456'
const ORG_ID = 'org-123'

const { buildOrganisationHolding } = createOrganisationBuilders()
// The PRN fixtures' ids are not ObjectIds, which the in-memory organisations
// repository requires, so the organisation is handed back as it stands.
const organisation = buildOrganisationHolding({
  organisationId: ORG_ID,
  registrationId: REG_ID,
  accreditationId: ACC_ID
})
// The ledger under test, numbered as `buildOrganisationHolding` numbers it.
const LEDGER = {
  organisationId: ORG_ID,
  registrationId: REG_ID,
  accreditationId: ACC_ID,
  organisationNumber: organisation.organisationNumber,
  registrationNumber: toRegistrationNumber(`REG-${REG_ID}`),
  accreditationNumber: toAccreditationNumber(`ACC-${ACC_ID}`),
  year: PRN_YEAR
}
const organisationAdministrationRepository = () => ({
  findById: async () => organisation
})
const PRN_ID = '507f1f77bcf86cd799439011'
const PRN_NUMBER = 'ER2600001'
const baseAt = new Date('2026-01-15T10:00:00.000Z')
const eventAt = new Date('2026-02-01T10:00:00.000Z')
const actor = { id: 'creator', name: 'Creator' }

const externalApiClientId = randomUUID()
const acceptUrl = `/v1/packaging-recycling-notes/${PRN_NUMBER}/accept`
const authHeaders = {
  authorization: `Bearer ${generateExternalApiToken(externalApiClientId)}`
}

/**
 * @param {PrnStatus} currentStatus
 * @returns {PackagingRecyclingNote}
 */
const buildPrn = (currentStatus) => ({
  id: PRN_ID,
  schemaVersion: 2,
  prnNumber: PRN_NUMBER,
  registration: { registrationNumber: LEDGER.registrationNumber },
  organisation: {
    organisationNumber: LEDGER.organisationNumber,
    name: 'Test Reprocessor'
  },
  accreditation: buildAccreditationSnapshot({
    accreditationNumber: LEDGER.accreditationNumber
  }),
  obligationYear: toYear(2026),
  issuedToOrganisation: { id: 'producer-1', name: 'Producer Org' },
  tonnage: 50,
  isExport: false,
  isDecemberWaste: false,
  version: 1,
  createdAt: baseAt,
  createdBy: actor,
  updatedAt: baseAt,
  updatedBy: actor,
  status: { currentStatus, currentStatusAt: baseAt, history: [] }
})

/**
 * @param {LedgerEventKind} kind
 * @param {number} number
 * @returns {LedgerEvent}
 */
const buildEvent = (kind, number) => ({
  ...LEDGER,
  number,
  kind,
  payload: { prnId: PRN_ID, amount: 50 },
  openingBalance: { amount: 100, availableAmount: 100 },
  closingBalance: { amount: 100, availableAmount: 50 },
  createdAt: eventAt,
  createdBy: { id: 'signatory', name: 'Signatory' }
})

let server
let ledgerRepository

/**
 * Starts a test server wired with real in-memory adapters: the PRN store, the
 * event stream, and the waste-balance store sharing that stream. The read-side
 * fold always runs, catching the persisted doc up to the stream before the
 * transition decision.
 *
 * @param {object} params
 * @param {PrnStatus} params.currentStatus
 * @param {LedgerEvent[]} params.events
 */
const startServer = async ({ currentStatus, events }) => {
  const laggingStores = createLaggingStores()
  ledgerRepository = createInMemoryLedgerRepository(events, laggingStores)()
  server = await createTestServer({
    laggingStores,
    config: {
      packagingRecyclingNotesExternalApi: {
        clientId: externalApiClientId,
        jwksUrl: cognitoJwksUrl
      }
    },
    repositories: {
      packagingRecyclingNotesRepository:
        createInMemoryPackagingRecyclingNotesRepository(
          [buildPrn(currentStatus)],
          [],
          laggingStores
        ),
      ledgerRepository: () => ledgerRepository,
      organisationAdministrationRepository
    }
  })
  return server
}

describe('external PRN transition read-side fold', () => {
  setupAuthContext()

  afterEach(async () => {
    await server.stop()
    config.reset('packagingRecyclingNotesExternalApi.clientId')
  })

  it('rejects an accept on a ledger PRN the stream has already cancelled', async () => {
    // The persisted doc is stale at awaiting_acceptance, but a cancel event in
    // the ledger stream means the PRN is really cancelled. Folding on read puts
    // the transition decision on the true status, so the accept conflicts.
    await startServer({
      currentStatus: PRN_STATUS.AWAITING_ACCEPTANCE,
      events: [buildEvent(LEDGER_EVENT_KIND.PRN_CANCELLED_AFTER_ISSUE, 1)]
    })

    const response = await server.inject({
      method: 'POST',
      url: acceptUrl,
      headers: authHeaders
    })

    expect(response.statusCode).toBe(StatusCodes.CONFLICT)
  })

  it('attributes a live RPD accept to the RPD service with no email', async () => {
    await startServer({
      currentStatus: PRN_STATUS.AWAITING_ACCEPTANCE,
      events: [
        partialMock(
          buildLedgerEvent({
            ...LEDGER,
            number: 1
          })
        )
      ]
    })

    const response = await server.inject({
      method: 'POST',
      url: acceptUrl,
      headers: authHeaders
    })

    expect(response.statusCode).toBe(StatusCodes.NO_CONTENT)
    await server.laggingStores.settled()

    const latest = (await ledgerRepository.findLedgerHead(LEDGER)).value?.latest
    expect(latest.kind).toBe(LEDGER_EVENT_KIND.PRN_ACCEPTED)
    expect(latest.createdBy).toEqual({
      id: externalApiClientId,
      name: 'RPD'
    })
  })
})

describe('mapTransitionError', () => {
  // Both wired external routes (accept, reject) drive PRODUCER-only transitions,
  // so a wrong-actor error never arises through them. The mapping is exercised
  // here directly to keep the generic handler's 400 path verified.
  it('maps a ledger slot conflict to a 409 without naming the ledger', () => {
    const error = new LedgerSlotConflictError({
      organisationNumber: toOrganisationNumber('500001'),
      registrationNumber: toRegistrationNumber('REG-1'),
      accreditationNumber: toAccreditationNumber('ACC-1'),
      year: PRN_YEAR,
      number: 2
    })

    const result = mapTransitionError(error, '/test', { error: () => {} })

    expect(result.isBoom).toBe(true)
    expect(result.output.statusCode).toBe(StatusCodes.CONFLICT)
    expect(result.output.payload.message).not.toContain('ACC-1')
  })

  it('maps an unauthorised transition to a 400', () => {
    const error = new UnauthorisedTransitionError(
      PRN_STATUS.AWAITING_CANCELLATION,
      PRN_STATUS.CANCELLED,
      PRN_ACTOR.PRODUCER
    )

    const result = mapTransitionError(error, '/test', { error: () => {} })

    expect(result.isBoom).toBe(true)
    expect(result.output.statusCode).toBe(StatusCodes.BAD_REQUEST)
  })
})
