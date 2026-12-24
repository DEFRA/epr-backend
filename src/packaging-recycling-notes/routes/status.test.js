import {
  TEST_ORGANISATION_NUMBER,
  PRN_YEAR,
  buildAccreditationSnapshot
} from '#packaging-recycling-notes/repository/contract/test-data.js'
import { toRegistrationNumber } from '#domain/organisations/numbers.js'
import { toYear } from '#common/helpers/dates/year.js'
import { StatusCodes } from 'http-status-codes'

import { createTestServer } from '#test/create-test-server.js'
import { createLaggingStores } from '#common/helpers/lagging-store.js'
import { createMockLogger } from '#test/mock-logger.js'
import { partialMock } from '#test/type-helpers.js'
import { asOperator } from '#test/inject-auth.js'
import { setupAuthContext } from '#vite/helpers/setup-auth-mocking.js'
import { PRN_STATUS } from '#packaging-recycling-notes/domain/model.js'
import { REGULATOR } from '#domain/organisations/model.js'
import { createOrganisationBuilders } from '#repositories/organisations/contract/test-data.js'
import {
  createInMemoryOrganisationReadRepository,
  accreditationsByYear,
  approvedStatusFrom,
  approvedTimelineFrom,
  buildReadAccreditation,
  buildReadOrganisation,
  buildReadReprocessorRegistration,
  ACCREDITATION_NUMBER,
  REPROCESSOR_NUMBER
} from '#organisation-read-model/test-support.js'
import { PrnNumberConflictError } from '#packaging-recycling-notes/repository/port.js'
import {
  LEDGER_EVENT_KIND,
  LedgerSlotConflictError
} from '#waste-balances/index.js'
import {
  buildLedgerEvent,
  buildPrnCreatedEvent,
  buildPrnIssuedEvent,
  buildPrnRejectedEvent,
  createInMemoryLedgerRepository
} from '#waste-balances/test-support.js'
import { createInMemoryPackagingRecyclingNotesRepository } from '#packaging-recycling-notes/repository/inmemory.js'
import { SCOPES } from '#common/helpers/auth/constants.js'

const mockCdpAuditing = vi.fn()

vi.mock('@defra/cdp-auditing', () => ({
  audit: (...args) => mockCdpAuditing(...args)
}))

const { buildOrganisation } = createOrganisationBuilders()

const prnId = '507f1f77bcf86cd799439011'

const { organisationNumber } = buildOrganisation()
// The ledger under test, numbered as the served organisation numbers it.
const LEDGER = {
  organisationNumber,
  registrationNumber: toRegistrationNumber(REPROCESSOR_NUMBER),
  accreditationNumber: ACCREDITATION_NUMBER,
  year: PRN_YEAR
}
const prns = `/organisations/${organisationNumber}/registrations/${REPROCESSOR_NUMBER}/accreditations/2026/packaging-recycling-notes`

/**
 * The read model serving the organisation with its one accreditation,
 * approved and submitted to the EA unless overridden.
 *
 * @param {{
 *   submittedToRegulator?: { code: 'ea' | 'nrw' | 'sepa' | 'niea' },
 *   laterStatus?: 'approved' | 'suspended' | 'cancelled'
 * }} [options]
 */
const organisationReadRepositoryWith = async ({
  submittedToRegulator = { code: 'ea' },
  laterStatus
} = {}) => {
  const timeline = approvedTimelineFrom('2026-07-01')
  const organisation = buildReadOrganisation({
    organisationNumber,
    registrations: {
      [REPROCESSOR_NUMBER]: buildReadReprocessorRegistration({
        submittedToRegulator,
        accreditations: accreditationsByYear(
          buildReadAccreditation({
            accreditationNumber: ACCREDITATION_NUMBER,
            status: laterStatus
              ? {
                  current: laterStatus,
                  lastUpdatedAt: '2026-08-01T09:00:00.000Z',
                  timeline: [
                    ...timeline,
                    { status: laterStatus, at: '2026-08-01T09:00:00.000Z' }
                  ]
                }
              : approvedStatusFrom('2026-07-01')
          })
        )
      })
    }
  })
  return createInMemoryOrganisationReadRepository([organisation])()
}

/** @import { LedgerBalanceSnapshot } from '#waste-balances/index.js' */

const SEED_BALANCE = { amount: 500, availableAmount: 500 }

/**
 * An in-memory stream seeded with one summary-log submission, opening the
 * ledgerId's ledger at the given balance so PRN commands resolve against it.
 * Passing `null` leaves the ledger absent, which the commands reject as
 * `NO_LEDGER`.
 *
 * @param {import('#common/helpers/lagging-store.js').LaggingStores} laggingStores
 * @param {LedgerBalanceSnapshot | null} [closingBalance]
 */
const seedStream = (laggingStores, closingBalance = SEED_BALANCE) =>
  createInMemoryLedgerRepository(
    closingBalance
      ? [
          partialMock(
            buildLedgerEvent({
              ...LEDGER,
              number: 1,
              payload: {
                summaryLogId: 'log-1',
                creditTotal: closingBalance.amount
              },
              openingBalance: { amount: 0, availableAmount: 0 },
              closingBalance
            })
          )
        ]
      : [],
    laggingStores
  )()

const createMockPrn = (overrides = {}) => ({
  id: prnId,
  version: 1,
  schemaVersion: 2,
  organisation: {
    organisationNumber: LEDGER.organisationNumber,
    name: 'Test Organisation'
  },
  registration: { registrationNumber: LEDGER.registrationNumber },
  accreditation: buildAccreditationSnapshot({
    accreditationNumber: LEDGER.accreditationNumber,
    submittedToRegulator: REGULATOR.EA
  }),
  obligationYear: toYear(2026),
  issuedToOrganisation: {
    id: 'producer-org-789',
    name: 'Producer Org'
  },
  tonnage: 100,
  isExport: false,
  isDecemberWaste: false,
  notes: 'Test notes',
  status: {
    currentStatus: PRN_STATUS.DRAFT,
    currentStatusAt: new Date(),
    history: [
      {
        status: PRN_STATUS.DRAFT,
        at: new Date(),
        by: { id: 'user-123', name: 'Test User' }
      }
    ]
  },
  createdAt: new Date(),
  createdBy: { id: 'user-123', name: 'Test User' },
  updatedAt: new Date(),
  updatedBy: null,
  ...overrides
})

describe('POST /organisations/{organisationNumber}/registrations/{registrationNumber}/accreditations/{year}/packaging-recycling-notes/{prnId}/status', () => {
  setupAuthContext()

  describe('writing a status transition', () => {
    let server
    /** @type {import('#common/helpers/lagging-store.js').LaggingStores} */
    let laggingStores
    let packagingRecyclingNotesRepository
    let ledgerRepository
    let organisationReadRepository
    const mockPrn = createMockPrn()

    beforeAll(async () => {
      server = await createTestServer({
        repositories: {
          packagingRecyclingNotesRepository: () =>
            packagingRecyclingNotesRepository,
          ledgerRepository: () => ledgerRepository,
          organisationReadRepository: () => organisationReadRepository
        }
      })

      await server.initialize()
    })

    beforeEach(async () => {
      vi.setSystemTime(new Date('2026-10-01T12:00:00.000Z'))
      organisationReadRepository = await organisationReadRepositoryWith()
      laggingStores = createLaggingStores()
      ledgerRepository = seedStream(laggingStores)
      packagingRecyclingNotesRepository =
        createInMemoryPackagingRecyclingNotesRepository(
          [mockPrn],
          [],
          laggingStores
        )({
          info: vi.fn(),
          error: vi.fn(),
          warn: vi.fn(),
          debug: vi.fn(),
          trace: vi.fn(),
          fatal: vi.fn(),
          child: vi.fn()
        })
      vi.spyOn(packagingRecyclingNotesRepository, 'findById')
      vi.spyOn(packagingRecyclingNotesRepository, 'updateStatus')
      vi.spyOn(packagingRecyclingNotesRepository, 'persistProjection')
    })

    afterEach(() => {
      vi.useRealTimers()
      vi.clearAllMocks()
    })

    afterAll(async () => {
      await server.stop()
    })

    describe('successful requests', () => {
      it('returns 200 and calls updateStatus with correct parameters', async () => {
        const response = await server.inject({
          method: 'POST',
          url: `${prns}/${prnId}/status`,
          ...asOperator(),
          payload: { status: PRN_STATUS.AWAITING_AUTHORISATION }
        })

        expect(response.statusCode).toBe(StatusCodes.OK)

        const body = JSON.parse(response.payload)
        expect(body.id).toBe(prnId)
        expect(body.status.current).toBe(PRN_STATUS.AWAITING_AUTHORISATION)
        expect(body.obligationYear).toBe(2026)

        expect(
          packagingRecyclingNotesRepository.persistProjection
        ).toHaveBeenCalledWith(
          expect.objectContaining({
            projection: expect.objectContaining({
              id: prnId,
              status: expect.objectContaining({
                currentStatus: PRN_STATUS.AWAITING_AUTHORISATION
              })
            })
          })
        )
      })

      it('does not generate PRN number for non-issuing transitions', async () => {
        packagingRecyclingNotesRepository.findById.mockResolvedValueOnce(
          createMockPrn()
        )

        await server.inject({
          method: 'POST',
          url: `${prns}/${prnId}/status`,
          ...asOperator(),
          payload: { status: PRN_STATUS.AWAITING_AUTHORISATION }
        })

        const { projection } =
          packagingRecyclingNotesRepository.persistProjection.mock.calls[0][0]
        expect(projection).not.toHaveProperty('prnNumber')
      })
    })

    describe('PRN number generation', () => {
      it('generates PRN number when issuing (transitioning to awaiting_acceptance)', async () => {
        const awaitingAuthPrn = createMockPrn({
          status: {
            currentStatus: PRN_STATUS.AWAITING_AUTHORISATION,
            history: [
              {
                status: PRN_STATUS.AWAITING_AUTHORISATION,
                at: new Date(),
                by: { id: 'user-123', name: 'Test User' }
              }
            ]
          }
        })

        packagingRecyclingNotesRepository.findById.mockResolvedValueOnce(
          awaitingAuthPrn
        )

        const response = await server.inject({
          method: 'POST',
          url: `${prns}/${prnId}/status`,
          ...asOperator(),
          payload: { status: PRN_STATUS.AWAITING_ACCEPTANCE }
        })

        expect(response.statusCode).toBe(StatusCodes.OK)

        expect(
          packagingRecyclingNotesRepository.persistProjection
        ).toHaveBeenCalledWith(
          expect.objectContaining({
            projection: expect.objectContaining({
              prnNumber: expect.stringMatching(/^ER26\d{5}$/)
            })
          })
        )
      })

      it('generates PRN number with X for exporter', async () => {
        const exporterPrn = createMockPrn({
          isExport: true,
          status: {
            currentStatus: PRN_STATUS.AWAITING_AUTHORISATION,
            history: [
              {
                status: PRN_STATUS.AWAITING_AUTHORISATION,
                at: new Date(),
                by: { id: 'user-123', name: 'Test User' }
              }
            ]
          }
        })

        packagingRecyclingNotesRepository.findById.mockResolvedValueOnce(
          exporterPrn
        )

        await server.inject({
          method: 'POST',
          url: `${prns}/${prnId}/status`,
          ...asOperator(),
          payload: { status: PRN_STATUS.AWAITING_ACCEPTANCE }
        })

        expect(
          packagingRecyclingNotesRepository.persistProjection
        ).toHaveBeenCalledWith(
          expect.objectContaining({
            projection: expect.objectContaining({
              prnNumber: expect.stringMatching(/^EX26\d{5}$/)
            })
          })
        )
      })

      it('uses regulator code for agency prefix', async () => {
        const awaitingAuthPrn = createMockPrn({
          status: {
            currentStatus: PRN_STATUS.AWAITING_AUTHORISATION,
            history: [
              {
                status: PRN_STATUS.AWAITING_AUTHORISATION,
                at: new Date(),
                by: { id: 'user-123', name: 'Test User' }
              }
            ]
          }
        })

        packagingRecyclingNotesRepository.findById.mockResolvedValueOnce(
          awaitingAuthPrn
        )

        organisationReadRepository = await organisationReadRepositoryWith({
          submittedToRegulator: { code: REGULATOR.NRW }
        })

        await server.inject({
          method: 'POST',
          url: `${prns}/${prnId}/status`,
          ...asOperator(),
          payload: { status: PRN_STATUS.AWAITING_ACCEPTANCE }
        })

        expect(
          packagingRecyclingNotesRepository.persistProjection
        ).toHaveBeenCalledWith(
          expect.objectContaining({
            projection: expect.objectContaining({
              prnNumber: expect.stringMatching(/^WR26\d{5}$/)
            })
          })
        )
      })

      it('returns PRN number in response when issuing', async () => {
        const awaitingAuthPrn = createMockPrn({
          status: {
            currentStatus: PRN_STATUS.AWAITING_AUTHORISATION,
            history: [
              {
                status: PRN_STATUS.AWAITING_AUTHORISATION,
                at: new Date(),
                by: { id: 'user-123', name: 'Test User' }
              }
            ]
          }
        })

        packagingRecyclingNotesRepository.findById.mockResolvedValueOnce(
          awaitingAuthPrn
        )

        const response = await server.inject({
          method: 'POST',
          url: `${prns}/${prnId}/status`,
          ...asOperator(),
          payload: { status: PRN_STATUS.AWAITING_ACCEPTANCE }
        })

        const body = JSON.parse(response.payload)
        expect(body.prnNumber).toMatch(/^ER26\d{5}$/)
      })

      it('retries with suffix when PRN number collision occurs', async () => {
        const awaitingAuthPrn = createMockPrn({
          status: {
            currentStatus: PRN_STATUS.AWAITING_AUTHORISATION,
            history: [
              {
                status: PRN_STATUS.AWAITING_AUTHORISATION,
                at: new Date(),
                by: { id: 'user-123', name: 'Test User' }
              }
            ]
          }
        })

        packagingRecyclingNotesRepository.findById.mockResolvedValueOnce(
          awaitingAuthPrn
        )

        // First persist throws a number collision, second succeeds
        packagingRecyclingNotesRepository.persistProjection
          .mockRejectedValueOnce(new PrnNumberConflictError('ER2612345'))
          .mockImplementationOnce(async ({ projection }) => projection)

        const response = await server.inject({
          method: 'POST',
          url: `${prns}/${prnId}/status`,
          ...asOperator(),
          payload: { status: PRN_STATUS.AWAITING_ACCEPTANCE }
        })

        expect(response.statusCode).toBe(StatusCodes.OK)

        // Two number reservations - one without suffix, one with A - then the
        // projection persist that follows the appended event.
        expect(
          packagingRecyclingNotesRepository.persistProjection
        ).toHaveBeenCalledTimes(3)

        // Second call should carry the A suffix
        const secondCall =
          packagingRecyclingNotesRepository.persistProjection.mock.calls[1][0]
        expect(secondCall.projection.prnNumber).toMatch(/^ER26\d{5}A$/)
      })

      it('continues through suffixes until one succeeds', async () => {
        const awaitingAuthPrn = createMockPrn({
          status: {
            currentStatus: PRN_STATUS.AWAITING_AUTHORISATION,
            history: [
              {
                status: PRN_STATUS.AWAITING_AUTHORISATION,
                at: new Date(),
                by: { id: 'user-123', name: 'Test User' }
              }
            ]
          }
        })

        packagingRecyclingNotesRepository.findById.mockResolvedValueOnce(
          awaitingAuthPrn
        )

        // First three persists throw collisions, fourth succeeds
        packagingRecyclingNotesRepository.persistProjection
          .mockRejectedValueOnce(new PrnNumberConflictError('ER2612345'))
          .mockRejectedValueOnce(new PrnNumberConflictError('ER2612345A'))
          .mockRejectedValueOnce(new PrnNumberConflictError('ER2612345B'))
          .mockImplementationOnce(async ({ projection }) => projection)

        const response = await server.inject({
          method: 'POST',
          url: `${prns}/${prnId}/status`,
          ...asOperator(),
          payload: { status: PRN_STATUS.AWAITING_ACCEPTANCE }
        })

        expect(response.statusCode).toBe(StatusCodes.OK)
        // Four number reservations, then the projection persist that follows
        // the appended event.
        expect(
          packagingRecyclingNotesRepository.persistProjection
        ).toHaveBeenCalledTimes(5)

        // Fourth call should carry the C suffix
        const fourthCall =
          packagingRecyclingNotesRepository.persistProjection.mock.calls[3][0]
        expect(fourthCall.projection.prnNumber).toMatch(/^ER26\d{5}C$/)
      })

      it('returns 500 when all suffix attempts are exhausted', async () => {
        const awaitingAuthPrn = createMockPrn({
          status: {
            currentStatus: PRN_STATUS.AWAITING_AUTHORISATION,
            history: [
              {
                status: PRN_STATUS.AWAITING_AUTHORISATION,
                at: new Date(),
                by: { id: 'user-123', name: 'Test User' }
              }
            ]
          }
        })

        packagingRecyclingNotesRepository.findById.mockResolvedValueOnce(
          awaitingAuthPrn
        )

        // All 27 attempts (no suffix + A-Z) throw conflict
        packagingRecyclingNotesRepository.persistProjection.mockRejectedValue(
          new PrnNumberConflictError('ER2612345')
        )

        const response = await server.inject({
          method: 'POST',
          url: `${prns}/${prnId}/status`,
          ...asOperator(),
          payload: { status: PRN_STATUS.AWAITING_ACCEPTANCE }
        })

        expect(response.statusCode).toBe(StatusCodes.INTERNAL_SERVER_ERROR)

        // Should have tried 27 times (no suffix + A through Z)
        expect(
          packagingRecyclingNotesRepository.persistProjection
        ).toHaveBeenCalledTimes(27)
      })

      it('returns 500 when non-collision error occurs during retry', async () => {
        const awaitingAuthPrn = createMockPrn({
          status: {
            currentStatus: PRN_STATUS.AWAITING_AUTHORISATION,
            history: [
              {
                status: PRN_STATUS.AWAITING_AUTHORISATION,
                at: new Date(),
                by: { id: 'user-123', name: 'Test User' }
              }
            ]
          }
        })

        packagingRecyclingNotesRepository.findById.mockResolvedValueOnce(
          awaitingAuthPrn
        )

        // First persist throws a collision, second throws a database error
        packagingRecyclingNotesRepository.persistProjection
          .mockRejectedValueOnce(new PrnNumberConflictError('ER2612345'))
          .mockRejectedValueOnce(new Error('Database connection lost'))

        const response = await server.inject({
          method: 'POST',
          url: `${prns}/${prnId}/status`,
          ...asOperator(),
          payload: { status: PRN_STATUS.AWAITING_ACCEPTANCE }
        })

        expect(response.statusCode).toBe(StatusCodes.INTERNAL_SERVER_ERROR)

        // Should have only tried twice before the non-collision error
        expect(
          packagingRecyclingNotesRepository.persistProjection
        ).toHaveBeenCalledTimes(2)
      })

      it('attributes the appended event to the authenticated user', async () => {
        const userId = 'specific-test-user-id'
        const userName = 'Test User Name'

        packagingRecyclingNotesRepository.findById.mockResolvedValueOnce(
          createMockPrn()
        )

        await server.inject({
          method: 'POST',
          url: `${prns}/${prnId}/status`,
          ...asOperator({
            id: userId,
            name: userName,
            email: 'test@example.com'
          }),
          payload: { status: PRN_STATUS.AWAITING_AUTHORISATION }
        })

        await laggingStores.settled()
        const { value: events } = await ledgerRepository.findAllInLedger(LEDGER)
        expect(events.at(-1)?.kind).toBe(LEDGER_EVENT_KIND.PRN_CREATED)
        expect(events.at(-1)?.createdBy).toEqual(
          expect.objectContaining({ id: userId, name: userName })
        )
      })

      it('falls back to unknown when credentials have no id or name', async () => {
        packagingRecyclingNotesRepository.findById.mockResolvedValueOnce(
          createMockPrn()
        )

        await server.inject({
          method: 'POST',
          url: `${prns}/${prnId}/status`,
          auth: {
            strategy: 'access-token',
            credentials: {
              scope: [SCOPES.organisationWrite]
            }
          },
          payload: { status: PRN_STATUS.AWAITING_AUTHORISATION }
        })

        await laggingStores.settled()
        const { value: events } = await ledgerRepository.findAllInLedger(LEDGER)
        expect(events.at(-1)?.createdBy).toEqual(
          expect.objectContaining({ id: 'unknown', name: 'unknown' })
        )
      })
    })

    describe('error handling', () => {
      it('returns 404 when PRN not found', async () => {
        const nonExistentId = '507f1f77bcf86cd799439099'

        packagingRecyclingNotesRepository.findById.mockResolvedValueOnce(null)

        const response = await server.inject({
          method: 'POST',
          url: `${prns}/${nonExistentId}/status`,
          ...asOperator(),
          payload: { status: PRN_STATUS.AWAITING_AUTHORISATION }
        })

        expect(response.statusCode).toBe(StatusCodes.NOT_FOUND)
      })

      it('returns 409 when a concurrent writer has already bumped the version', async () => {
        const stale = await packagingRecyclingNotesRepository.findById(prnId)

        await packagingRecyclingNotesRepository.updateStatus({
          id: prnId,
          version: stale.version,
          status: PRN_STATUS.AWAITING_AUTHORISATION,
          updatedBy: { id: 'other-writer', name: 'Other Writer' },
          updatedAt: new Date(),
          operation: {
            slot: 'created',
            at: new Date(),
            by: { id: 'other-writer', name: 'Other Writer' }
          }
        })

        packagingRecyclingNotesRepository.findById.mockResolvedValueOnce(stale)

        const response = await server.inject({
          method: 'POST',
          url: `${prns}/${prnId}/status`,
          ...asOperator(),
          payload: { status: PRN_STATUS.AWAITING_AUTHORISATION }
        })

        expect(response.statusCode).toBe(StatusCodes.CONFLICT)
        // The versions the repository names are for the logs; a caller that
        // hits a conflict is told what happened and what to do about it.
        expect(response.payload).not.toContain('Version conflict')
        expect(JSON.parse(response.payload).message).toBe(
          'This PRN was updated by another request. Please try again.'
        )
      })

      it('returns 409 naming the combined balance when confirming a draft beyond it', async () => {
        ledgerRepository = seedStream(laggingStores, {
          amount: 15,
          availableAmount: 15,
          decemberAmount: -5,
          decemberAvailableAmount: -5
        })

        const response = await server.inject({
          method: 'POST',
          url: `${prns}/${prnId}/status`,
          ...asOperator(),
          payload: { status: PRN_STATUS.AWAITING_AUTHORISATION }
        })

        expect(response.statusCode).toBe(StatusCodes.CONFLICT)
        expect(JSON.parse(response.payload)).toMatchObject({
          message: 'Insufficient combined available waste balance',
          code: 'INSUFFICIENT_AVAILABLE_BALANCE',
          exceededBalance: 'combined'
        })
      })

      it('returns 409 when another writer takes the ledger slot first', async () => {
        ledgerRepository.appendEvents = vi.fn().mockRejectedValue(
          new LedgerSlotConflictError({
            ...LEDGER,
            number: 2
          })
        )

        const response = await server.inject({
          method: 'POST',
          url: `${prns}/${prnId}/status`,
          ...asOperator(),
          payload: { status: PRN_STATUS.AWAITING_AUTHORISATION }
        })

        expect(response.statusCode).toBe(StatusCodes.CONFLICT)
      })

      it('returns 404 when PRN belongs to different organisation', async () => {
        packagingRecyclingNotesRepository.findById.mockResolvedValueOnce(
          createMockPrn({
            organisation: {
              id: 'different-org',
              organisationNumber: TEST_ORGANISATION_NUMBER,
              name: 'Other Organisation'
            }
          })
        )

        const response = await server.inject({
          method: 'POST',
          url: `${prns}/${prnId}/status`,
          ...asOperator(),
          payload: { status: PRN_STATUS.AWAITING_AUTHORISATION }
        })

        expect(response.statusCode).toBe(StatusCodes.NOT_FOUND)
      })

      it('returns 400 for invalid status transition', async () => {
        // Create a PRN that's already in ACCEPTED status
        const createdPrnId = '507f1f77bcf86cd799439022'
        const createdPrn = createMockPrn({
          id: createdPrnId,
          status: {
            currentStatus: PRN_STATUS.ACCEPTED,
            history: [
              {
                status: PRN_STATUS.ACCEPTED,
                at: new Date(),
                by: { id: 'user-123', name: 'Test User' }
              }
            ]
          }
        })

        packagingRecyclingNotesRepository.findById.mockResolvedValueOnce(
          createdPrn
        )

        const response = await server.inject({
          method: 'POST',
          url: `${prns}/${createdPrnId}/status`,
          ...asOperator(),
          payload: { status: PRN_STATUS.DRAFT }
        })

        expect(response.statusCode).toBe(StatusCodes.BAD_REQUEST)
        expect(response.payload).toContain('No transition exists from')
      })

      it('returns 400 when an operator attempts to cancel an accepted PRN (PAE-1823, service-maintainer-only edge)', async () => {
        // accepted -> cancelled is a real transition (INTERNAL_ACTOR_BY_STATUS
        // has no entry for 'accepted', so the operator route can never resolve
        // an actor for it) - only the admin route can drive it, as
        // PRN_ACTOR.SERVICE_MAINTAINER, which this route can never supply.
        const createdPrnId = '507f1f77bcf86cd799439044'
        const createdPrn = createMockPrn({
          id: createdPrnId,
          status: {
            currentStatus: PRN_STATUS.ACCEPTED,
            history: [
              {
                status: PRN_STATUS.ACCEPTED,
                at: new Date(),
                by: { id: 'user-123', name: 'Test User' }
              }
            ]
          }
        })

        packagingRecyclingNotesRepository.findById.mockResolvedValueOnce(
          createdPrn
        )

        const response = await server.inject({
          method: 'POST',
          url: `${prns}/${createdPrnId}/status`,
          ...asOperator(),
          payload: { status: PRN_STATUS.CANCELLED }
        })

        expect(response.statusCode).toBe(StatusCodes.BAD_REQUEST)
        expect(response.payload).toContain('is not permitted')
      })

      it('returns 400 when PRN has unknown current status', async () => {
        const unknownStatusPrnId = '507f1f77bcf86cd799439033'
        const unknownStatusPrn = createMockPrn({
          id: unknownStatusPrnId,
          status: {
            currentStatus: 'unknown_status',
            history: [
              {
                status: 'unknown_status',
                at: new Date(),
                by: { id: 'user-123', name: 'Test User' }
              }
            ]
          }
        })

        packagingRecyclingNotesRepository.findById.mockResolvedValueOnce(
          unknownStatusPrn
        )

        const response = await server.inject({
          method: 'POST',
          url: `${prns}/${unknownStatusPrnId}/status`,
          ...asOperator(),
          payload: { status: PRN_STATUS.AWAITING_AUTHORISATION }
        })

        expect(response.statusCode).toBe(StatusCodes.BAD_REQUEST)
        expect(response.payload).toContain('No transition exists from')
      })

      it('returns 422 for invalid PRN id format', async () => {
        const invalidId = 'invalid-id'

        const response = await server.inject({
          method: 'POST',
          url: `${prns}/${invalidId}/status`,
          ...asOperator(),
          payload: { status: PRN_STATUS.AWAITING_AUTHORISATION }
        })

        expect(response.statusCode).toBe(StatusCodes.UNPROCESSABLE_ENTITY)
      })

      it('returns 422 for invalid status value', async () => {
        const response = await server.inject({
          method: 'POST',
          url: `${prns}/${prnId}/status`,
          ...asOperator(),
          payload: { status: 'invalid_status' }
        })

        expect(response.statusCode).toBe(StatusCodes.UNPROCESSABLE_ENTITY)
      })

      it.each(['suspended', 'cancelled'])(
        'returns 403 when issuing a PRN on a %s accreditation',
        async (status) => {
          const awaitingAuthPrnId = '507f1f77bcf86cd799439044'
          const awaitingAuthPrn = createMockPrn({
            id: awaitingAuthPrnId,
            status: {
              currentStatus: PRN_STATUS.AWAITING_AUTHORISATION,
              history: [
                {
                  status: PRN_STATUS.AWAITING_AUTHORISATION,
                  at: new Date(),
                  by: { id: 'user-123', name: 'Test User' }
                }
              ]
            }
          })

          packagingRecyclingNotesRepository.findById.mockResolvedValueOnce(
            awaitingAuthPrn
          )
          organisationReadRepository = await organisationReadRepositoryWith({
            laterStatus: /** @type {'suspended' | 'cancelled'} */ (status)
          })

          const response = await server.inject({
            method: 'POST',
            url: `${prns}/${awaitingAuthPrnId}/status`,
            ...asOperator(),
            payload: { status: PRN_STATUS.AWAITING_ACCEPTANCE }
          })

          expect(response.statusCode).toBe(StatusCodes.FORBIDDEN)
          expect(response.payload).toContain(
            `Cannot issue a PRN on a ${status} accreditation`
          )
        }
      )

      it.for([
        {
          description: 'unissued',
          from: PRN_STATUS.AWAITING_AUTHORISATION,
          to: PRN_STATUS.AWAITING_ACCEPTANCE
        },
        {
          description: 'undeleted',
          from: PRN_STATUS.AWAITING_AUTHORISATION,
          to: PRN_STATUS.DELETED
        },
        {
          description: 'undiscarded',
          from: PRN_STATUS.DRAFT,
          to: PRN_STATUS.DISCARDED
        },
        {
          description: 'uncancelled',
          from: PRN_STATUS.AWAITING_CANCELLATION,
          to: PRN_STATUS.CANCELLED
        }
      ])(
        'should return 409 relevant-year-closed and leave the PRN $description once the year has closed',
        async ({ from, to }) => {
          vi.setSystemTime(new Date('2027-01-31T23:30:00.000Z'))
          const closedYearPrnId = '507f1f77bcf86cd799439055'
          packagingRecyclingNotesRepository.findById.mockResolvedValueOnce(
            createMockPrn({
              id: closedYearPrnId,
              status: {
                currentStatus: from,
                history: [
                  {
                    status: from,
                    at: new Date('2027-01-15T00:00:00.000Z'),
                    by: { id: 'user-123', name: 'Test User' }
                  }
                ]
              }
            })
          )

          const response = await server.inject({
            method: 'POST',
            url: `${prns}/${closedYearPrnId}/status`,
            ...asOperator(),
            payload: { status: to }
          })

          expect(response.statusCode).toBe(StatusCodes.CONFLICT)
          expect(JSON.parse(response.payload).errors).toEqual([
            {
              status: '409',
              code: 'relevant-year-closed',
              title: 'PRN issuing for this year has closed',
              meta: {
                reason: 'deadlinePassed',
                period: {
                  to: '2027-01-31',
                  closesAt: '2027-01-31T23:30:00.000Z'
                }
              }
            }
          ])
          expect(
            packagingRecyclingNotesRepository.persistProjection
          ).not.toHaveBeenCalled()
        }
      )

      it('should log the refusal with code relevant-year-closed', async () => {
        vi.setSystemTime(new Date('2027-01-31T23:30:00.000Z'))
        const closedYearPrnId = '507f1f77bcf86cd799439056'
        packagingRecyclingNotesRepository.findById.mockResolvedValueOnce(
          createMockPrn({ id: closedYearPrnId })
        )

        await server.inject({
          method: 'POST',
          url: `${prns}/${closedYearPrnId}/status`,
          ...asOperator(),
          payload: { status: PRN_STATUS.AWAITING_AUTHORISATION }
        })

        expect(server.loggerMocks.warn).toHaveBeenCalledWith(
          expect.objectContaining({
            error: expect.objectContaining({ code: 'relevant-year-closed' }),
            event: expect.objectContaining({
              reason: `prnId=${closedYearPrnId} rejected=relevant-year-closed`
            })
          })
        )
      })

      it('returns 500 when the projection persist returns null', async () => {
        // Reset PRN to draft status for this test
        packagingRecyclingNotesRepository.findById.mockResolvedValueOnce(
          createMockPrn()
        )
        packagingRecyclingNotesRepository.persistProjection.mockResolvedValueOnce(
          null
        )

        const response = await server.inject({
          method: 'POST',
          url: `${prns}/${prnId}/status`,
          ...asOperator(),
          payload: { status: PRN_STATUS.AWAITING_AUTHORISATION }
        })

        expect(response.statusCode).toBe(StatusCodes.INTERNAL_SERVER_ERROR)
      })

      it('returns 500 when repository throws non-Boom error', async () => {
        // Reset PRN to draft status for this test
        packagingRecyclingNotesRepository.findById.mockResolvedValueOnce(
          createMockPrn()
        )
        packagingRecyclingNotesRepository.persistProjection.mockRejectedValueOnce(
          new Error('Database connection failed')
        )

        const response = await server.inject({
          method: 'POST',
          url: `${prns}/${prnId}/status`,
          ...asOperator(),
          payload: { status: PRN_STATUS.AWAITING_AUTHORISATION }
        })

        expect(response.statusCode).toBe(StatusCodes.INTERNAL_SERVER_ERROR)
      })

      it('returns 400 when the accreditation has no waste balance ledger', async () => {
        ledgerRepository = seedStream(laggingStores, null)
        packagingRecyclingNotesRepository.findById.mockResolvedValueOnce(
          createMockPrn()
        )

        const response = await server.inject({
          method: 'POST',
          url: `${prns}/${prnId}/status`,
          ...asOperator(),
          payload: { status: PRN_STATUS.AWAITING_AUTHORISATION }
        })

        expect(response.statusCode).toBe(StatusCodes.BAD_REQUEST)
        expect(response.payload).toContain('No waste balance found')
      })
    })

    describe('actor enforcement', () => {
      it('blocks producer transitions via internal route', async () => {
        const awaitingAcceptancePrn = createMockPrn({
          prnNumber: 'ER2600001',
          status: {
            currentStatus: PRN_STATUS.AWAITING_ACCEPTANCE,
            history: [
              {
                status: PRN_STATUS.AWAITING_ACCEPTANCE,
                updatedAt: new Date()
              }
            ]
          }
        })

        packagingRecyclingNotesRepository.findById.mockResolvedValueOnce(
          awaitingAcceptancePrn
        )

        const response = await server.inject({
          method: 'POST',
          url: `${prns}/${prnId}/status`,
          ...asOperator(),
          payload: { status: PRN_STATUS.ACCEPTED }
        })

        expect(response.statusCode).toBe(StatusCodes.BAD_REQUEST)
        expect(response.payload).toContain('is not permitted to transition')
      })

      it('appends no balance event for blocked transitions', async () => {
        const awaitingAcceptancePrn = createMockPrn({
          prnNumber: 'ER2600001',
          status: {
            currentStatus: PRN_STATUS.AWAITING_ACCEPTANCE,
            history: [
              {
                status: PRN_STATUS.AWAITING_ACCEPTANCE,
                updatedAt: new Date()
              }
            ]
          }
        })

        packagingRecyclingNotesRepository.findById.mockResolvedValueOnce(
          awaitingAcceptancePrn
        )

        const response = await server.inject({
          method: 'POST',
          url: `${prns}/${prnId}/status`,
          ...asOperator(),
          payload: { status: PRN_STATUS.ACCEPTED }
        })

        expect(response.statusCode).toBe(StatusCodes.BAD_REQUEST)
        await laggingStores.settled()
        const { value: events } = await ledgerRepository.findAllInLedger(LEDGER)
        expect(events).toHaveLength(1)
        expect(events[0]?.kind).toBe(LEDGER_EVENT_KIND.SUMMARY_LOG_SUBMITTED)
      })
    })

    describe('through the lifecycle', () => {
      let requested = false

      beforeEach(() => {
        requested = false
      })

      /**
       * Requests the transition, some time after any request before it.
       *
       * @param {string} status
       */
      const transitionTo = async (status) => {
        if (requested) {
          await laggingStores.timePassesBetweenRequests()
        }
        requested = true
        const response = await server.inject({
          method: 'POST',
          url: `${prns}/${prnId}/status`,
          ...asOperator(),
          payload: { status }
        })
        return {
          statusCode: response.statusCode,
          body: JSON.parse(response.payload)
        }
      }

      const ledgerEvents = async () =>
        (await ledgerRepository.findAllInLedger(LEDGER)).value

      it('refuses a draft to draft self-transition', async () => {
        const { statusCode, body } = await transitionTo(PRN_STATUS.DRAFT)

        expect(statusCode).toBe(StatusCodes.BAD_REQUEST)
        expect(body.message).toBe('No transition exists from draft to draft')
      })

      it('discards a draft, then refuses any further transition', async () => {
        const discarded = await transitionTo(PRN_STATUS.DISCARDED)

        expect(discarded.statusCode).toBe(StatusCodes.OK)
        expect(discarded.body.status.current).toBe(PRN_STATUS.DISCARDED)

        const toAuthorisation = await transitionTo(
          PRN_STATUS.AWAITING_AUTHORISATION
        )
        expect(toAuthorisation.statusCode).toBe(StatusCodes.BAD_REQUEST)
        expect(toAuthorisation.body.message).toBe(
          'No transition exists from discarded to awaiting_authorisation'
        )

        const toDraft = await transitionTo(PRN_STATUS.DRAFT)
        expect(toDraft.statusCode).toBe(StatusCodes.BAD_REQUEST)
        expect(toDraft.body.message).toBe(
          'No transition exists from discarded to draft'
        )

        await laggingStores.settled()
        const events = await ledgerEvents()
        expect(events).toHaveLength(1)
        expect(events[0]?.kind).toBe(LEDGER_EVENT_KIND.SUMMARY_LOG_SUBMITTED)
      })

      it('deletes a PRN awaiting authorisation, then refuses to issue it', async () => {
        const authorised = await transitionTo(PRN_STATUS.AWAITING_AUTHORISATION)
        expect(authorised.statusCode).toBe(StatusCodes.OK)

        const deleted = await transitionTo(PRN_STATUS.DELETED)
        expect(deleted.statusCode).toBe(StatusCodes.OK)
        expect(deleted.body.status.current).toBe(PRN_STATUS.DELETED)
        await laggingStores.settled()
        const cancelled = (await ledgerEvents()).at(-1)
        expect(cancelled?.kind).toBe(LEDGER_EVENT_KIND.PRN_CREATION_CANCELLED)
        expect(cancelled?.payload).toEqual(
          expect.objectContaining({ prnId, amount: 100 })
        )
        expect(cancelled?.closingBalance).toEqual(SEED_BALANCE)

        const issued = await transitionTo(PRN_STATUS.AWAITING_ACCEPTANCE)
        expect(issued.statusCode).toBe(StatusCodes.BAD_REQUEST)
        expect(issued.body.message).toBe(
          'No transition exists from deleted to awaiting_acceptance'
        )
      })

      /**
       * @param {string} from
       * @param {string} to
       */
      const expectOneTransitionAudit = (from, to) => {
        expect(mockCdpAuditing).toHaveBeenCalledTimes(1)
        const [{ event, context }] = mockCdpAuditing.mock.calls[0]
        expect(event).toEqual({
          category: 'waste-reporting',
          subCategory: 'packaging-recycling-notes',
          action: 'status-transition'
        })
        expect(Object.keys(context).sort()).toEqual([
          'accreditationNumber',
          'next',
          'organisationNumber',
          'previous',
          'prnId',
          'registrationNumber'
        ])
        expect(context.organisationNumber).toBe(LEDGER.organisationNumber)
        expect(context.registrationNumber).toBe(LEDGER.registrationNumber)
        expect(context.accreditationNumber).toBe(LEDGER.accreditationNumber)
        expect(context.prnId).toBe(prnId)
        expect(context.previous.status.currentStatus).toBe(from)
        expect(context.next.status.currentStatus).toBe(to)
      }

      it('audits authorising a draft', async () => {
        const { statusCode } = await transitionTo(
          PRN_STATUS.AWAITING_AUTHORISATION
        )

        expect(statusCode).toBe(StatusCodes.OK)
        expectOneTransitionAudit(
          PRN_STATUS.DRAFT,
          PRN_STATUS.AWAITING_AUTHORISATION
        )
      })

      it('audits issuing an authorised PRN', async () => {
        await transitionTo(PRN_STATUS.AWAITING_AUTHORISATION)
        mockCdpAuditing.mockClear()

        const { statusCode } = await transitionTo(
          PRN_STATUS.AWAITING_ACCEPTANCE
        )

        expect(statusCode).toBe(StatusCodes.OK)
        expectOneTransitionAudit(
          PRN_STATUS.AWAITING_AUTHORISATION,
          PRN_STATUS.AWAITING_ACCEPTANCE
        )
      })

      it('cancels a rejected PRN, keeping its rejection and recording no acceptance', async () => {
        const rejected = {
          at: new Date('2026-02-01T10:00:00.000Z'),
          by: { id: 'producer-1', name: 'Producer Contact' }
        }
        packagingRecyclingNotesRepository =
          createInMemoryPackagingRecyclingNotesRepository(
            [
              createMockPrn({
                prnNumber: 'ER2600001',
                status: {
                  currentStatus: PRN_STATUS.AWAITING_CANCELLATION,
                  currentStatusAt: rejected.at,
                  rejected,
                  history: [
                    {
                      status: PRN_STATUS.AWAITING_CANCELLATION,
                      at: rejected.at,
                      by: rejected.by
                    }
                  ]
                }
              })
            ],
            [],
            laggingStores
          )(createMockLogger())
        const ledgerId = LEDGER
        const issuance = { prnId, amount: 100 }
        ledgerRepository = createInMemoryLedgerRepository(
          [
            partialMock(
              buildLedgerEvent({
                ...ledgerId,
                payload: { summaryLogId: 'log-1', creditTotal: 500 },
                closingBalance: SEED_BALANCE
              })
            ),
            partialMock(
              buildPrnCreatedEvent({
                ...ledgerId,
                number: 2,
                payload: issuance,
                openingBalance: SEED_BALANCE,
                closingBalance: { amount: 500, availableAmount: 400 }
              })
            ),
            partialMock(
              buildPrnIssuedEvent({
                ...ledgerId,
                number: 3,
                payload: issuance,
                openingBalance: { amount: 500, availableAmount: 400 },
                closingBalance: { amount: 400, availableAmount: 400 }
              })
            ),
            partialMock(
              buildPrnRejectedEvent({
                ...ledgerId,
                number: 4,
                payload: issuance,
                openingBalance: { amount: 400, availableAmount: 400 },
                closingBalance: { amount: 400, availableAmount: 400 },
                createdAt: rejected.at,
                createdBy: rejected.by
              })
            )
          ],
          laggingStores
        )()

        const { statusCode } = await transitionTo(PRN_STATUS.CANCELLED)

        expect(statusCode).toBe(StatusCodes.OK)
        await laggingStores.settled()
        const stored = await packagingRecyclingNotesRepository.findById(prnId)
        expect(stored?.status.currentStatus).toBe(PRN_STATUS.CANCELLED)
        expect(stored?.status.rejected).toEqual(rejected)
        expect(stored?.status.accepted).toBeUndefined()
        const credited = (await ledgerEvents()).at(-1)
        expect(credited?.kind).toBe(LEDGER_EVENT_KIND.PRN_CANCELLED_AFTER_ISSUE)
        expect(credited?.payload).toEqual(expect.objectContaining(issuance))
        expect(credited?.closingBalance).toEqual(SEED_BALANCE)
      })

      it('authorises a draft while the accreditation is suspended, then refuses to issue it', async () => {
        organisationReadRepository = await organisationReadRepositoryWith({
          laterStatus: 'suspended'
        })

        const authorised = await transitionTo(PRN_STATUS.AWAITING_AUTHORISATION)
        expect(authorised.statusCode).toBe(StatusCodes.OK)
        expect(authorised.body.status.current).toBe(
          PRN_STATUS.AWAITING_AUTHORISATION
        )

        const issued = await transitionTo(PRN_STATUS.AWAITING_ACCEPTANCE)
        expect(issued.statusCode).toBe(StatusCodes.FORBIDDEN)
        expect(issued.body.message).toBe(
          'Cannot issue a PRN on a suspended accreditation'
        )
      })
    })
  })
})
