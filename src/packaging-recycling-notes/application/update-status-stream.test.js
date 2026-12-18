import {
  PRN_YEAR,
  buildAccreditationSnapshot,
  pinClockWithinPrnYear
} from '#packaging-recycling-notes/repository/contract/test-data.js'
import {
  toAccreditationNumber,
  toOrganisationNumber,
  toRegistrationNumber
} from '#domain/organisations/numbers.js'
import { toYear } from '#common/helpers/dates/year.js'
import { describe, it, expect, vi, afterEach } from 'vitest'

import { createLaggingStores } from '#common/helpers/lagging-store.js'

import {
  PRN_STATUS,
  PRN_ACTOR,
  AccreditationStatusError
} from '#packaging-recycling-notes/domain/model.js'
import { LEDGER_EVENT_KIND } from '#waste-balances/repository/ledger-schema.js'
import { createInMemoryPackagingRecyclingNotesRepository } from '#packaging-recycling-notes/repository/inmemory.js'
import { createInMemoryLedgerRepository } from '#waste-balances/test-support.js'
import { readRepositoryHolding } from './issuing-accreditation-test-helpers.js'
import { toSummaryLogFileId } from '#summary-logs/domain/ids.js'

vi.mock('./metrics.js', () => ({
  prnMetrics: {
    recordStatusTransition: vi.fn().mockResolvedValue(undefined)
  }
}))

const { updatePrnStatus } = await import('./update-status.js')
const { getProjectedPrnByNumber, getProjectedPrnById } =
  await import('./get-projected-prn.js')

// The ledger under test.
const LEDGER = {
  organisationNumber: toOrganisationNumber('500123'),
  registrationNumber: toRegistrationNumber('R26ER5001230456PA'),
  accreditationNumber: toAccreditationNumber('A26ER5001230456PA'),
  year: PRN_YEAR
}
const PRN_ID = '507f1f77bcf86cd799439011'
const PRN_NUMBER = 'ER2600001'
const TONNAGE = 50
const SEED_NUMBER = 1
const APPENDED_WATERMARK = 2
const USER = { id: 'user-789', name: 'Test User' }
const EVENT_AT = new Date('2026-02-01T12:00:00.000Z')

const buildLogger = () => ({
  info: vi.fn(),
  error: vi.fn(),
  warn: vi.fn(),
  debug: vi.fn(),
  trace: vi.fn(),
  fatal: vi.fn(),
  child: vi.fn()
})

/**
 * @returns {import('#packaging-recycling-notes/domain/model.js').PackagingRecyclingNote}
 */
const buildPrn = (overrides = {}) => ({
  id: PRN_ID,
  schemaVersion: 2,
  version: 3,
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
  tonnage: TONNAGE,
  isExport: false,
  isDecemberWaste: false,
  status: {
    currentStatus: PRN_STATUS.DRAFT,
    currentStatusAt: EVENT_AT,
    history: []
  },
  createdAt: EVENT_AT,
  createdBy: USER,
  updatedAt: EVENT_AT,
  updatedBy: USER,
  ...overrides
})

const buildLedgerEvent = (kind, number = APPENDED_WATERMARK) => ({
  ...LEDGER,
  number,
  kind,
  payload: {
    prnId: PRN_ID,
    amount: TONNAGE,
    ...(kind === LEDGER_EVENT_KIND.PRN_ISSUED && { prnNumber: PRN_NUMBER })
  },
  openingBalance: { amount: 1000, availableAmount: 1000 },
  closingBalance: { amount: 1000, availableAmount: 950 },
  createdAt: EVENT_AT,
  createdBy: USER
})

/**
 * Seed the ledger with a summary-log submission so the read fold resolves a
 * non-zero balance with room to spare. The first PRN command then appends at
 * APPENDED_WATERMARK.
 *
 * @param {import('#common/helpers/lagging-store.js').LaggingStores} [laggingStores]
 */
const buildSeededLedgerRepository = (laggingStores) =>
  createInMemoryLedgerRepository(
    [
      {
        ...LEDGER,
        number: SEED_NUMBER,
        kind: LEDGER_EVENT_KIND.SUMMARY_LOG_SUBMITTED,
        payload: {
          summaryLogId: toSummaryLogFileId('seed'),
          creditTotal: 1000
        },
        openingBalance: { amount: 0, availableAmount: 0 },
        closingBalance: { amount: 1000, availableAmount: 1000 },
        createdAt: EVENT_AT,
        createdBy: USER
      }
    ],
    laggingStores
  )()

/** @param {{ status?: 'approved' | 'suspended' | 'cancelled' }} [accreditation] */
const buildOrganisationReadRepository = (accreditation = {}) =>
  readRepositoryHolding({ ...LEDGER, ...accreditation })

const buildLedgerRepositories = (storedPrn, events = []) => {
  const laggingStores = createLaggingStores()
  const packagingRecyclingNotesRepository =
    createInMemoryPackagingRecyclingNotesRepository(
      [storedPrn],
      [],
      laggingStores
    )(buildLogger())
  const ledgerRepository = createInMemoryLedgerRepository(
    events,
    laggingStores
  )()
  return {
    laggingStores,
    packagingRecyclingNotesRepository,
    ledgerRepository
  }
}

const callUpdate = (overrides) =>
  updatePrnStatus({
    logger: buildLogger(),
    id: PRN_ID,
    accreditationNumbers: LEDGER,
    user: USER,
    prnEvents: { onCancelled: vi.fn().mockResolvedValue(undefined) },
    ...overrides
  })

pinClockWithinPrnYear()

afterEach(() => {
  vi.clearAllMocks()
})

describe('updatePrnStatus on the ledger (event-first) path', () => {
  it('persists a projection carrying the appended watermark when creating', async () => {
    const storedPrn = buildPrn({
      version: 1,
      status: { currentStatus: PRN_STATUS.DRAFT, history: [] }
    })
    const laggingStores = createLaggingStores()
    const packagingRecyclingNotesRepository =
      createInMemoryPackagingRecyclingNotesRepository(
        [storedPrn],
        [],
        laggingStores
      )(buildLogger())
    const ledgerRepository = buildSeededLedgerRepository(laggingStores)

    await callUpdate({
      prnRepository: packagingRecyclingNotesRepository,
      ledgerRepository,
      organisationReadRepository: buildOrganisationReadRepository(),
      providedPrn: storedPrn,
      newStatus: PRN_STATUS.AWAITING_AUTHORISATION,
      actor: PRN_ACTOR.REPROCESSOR_EXPORTER
    })

    await laggingStores.settled()
    const reread = await packagingRecyclingNotesRepository.findById(PRN_ID)
    expect(reread?.status.currentStatus).toBe(PRN_STATUS.AWAITING_AUTHORISATION)
    expect(reread?.lastAppliedEventNumber).toBe(APPENDED_WATERMARK)
    expect(reread?.version).toBe(2)
  })

  it('takes the note number before the issuing event and projects after it', async () => {
    const persistProjection = vi
      .fn()
      .mockImplementation(async ({ projection }) => projection)
    const prnRepository = { findById: vi.fn(), persistProjection }
    const ledgerRepository = buildSeededLedgerRepository()
    const appendEvents = vi.spyOn(ledgerRepository, 'appendEvents')

    await callUpdate({
      prnRepository,
      ledgerRepository,
      organisationReadRepository: buildOrganisationReadRepository(),
      providedPrn: buildPrn({
        status: {
          currentStatus: PRN_STATUS.AWAITING_AUTHORISATION,
          history: []
        }
      }),
      newStatus: PRN_STATUS.AWAITING_ACCEPTANCE,
      actor: PRN_ACTOR.SIGNATORY
    })

    const [numbering, projecting] = persistProjection.mock.invocationCallOrder
    const [appending] = appendEvents.mock.invocationCallOrder
    expect(numbering).toBeLessThan(appending)
    expect(appending).toBeLessThan(projecting)

    expect(persistProjection.mock.calls[0][0].projection.prnNumber).toEqual(
      expect.any(String)
    )
    expect(persistProjection).toHaveBeenLastCalledWith(
      expect.objectContaining({
        projection: expect.objectContaining({
          lastAppliedEventNumber: APPENDED_WATERMARK
        })
      })
    )
  })

  it('records an accepted December-waste PRN obligation year in the ledger event', async () => {
    const storedPrn = buildPrn({
      version: 1,
      isDecemberWaste: true,
      status: {
        currentStatus: PRN_STATUS.AWAITING_ACCEPTANCE,
        history: []
      }
    })
    const laggingStores = createLaggingStores()
    const packagingRecyclingNotesRepository =
      createInMemoryPackagingRecyclingNotesRepository(
        [storedPrn],
        [],
        laggingStores
      )(buildLogger())
    const ledgerRepository = buildSeededLedgerRepository(laggingStores)

    await callUpdate({
      prnRepository: packagingRecyclingNotesRepository,
      ledgerRepository,
      organisationReadRepository: buildOrganisationReadRepository(),
      providedPrn: storedPrn,
      newStatus: PRN_STATUS.ACCEPTED,
      actor: PRN_ACTOR.PRODUCER,
      obligationYear: toYear(2027)
    })

    await laggingStores.settled()
    const latest = (await ledgerRepository.findLedgerHead(LEDGER)).value?.latest
    const reread = await packagingRecyclingNotesRepository.findById(PRN_ID)

    // Acceptance moves no pool, so it loads no accreditation and writes none -
    // the pool that matters was recorded on the raise.
    expect(latest?.payload).toEqual({
      prnId: PRN_ID,
      amount: TONNAGE,
      obligationYear: toYear(2027)
    })
    expect(reread?.obligationYear).toBe(2027)
  })

  it.each(/** @type {const} */ (['suspended', 'cancelled']))(
    'rejects issuance on a %s accreditation before appending any event',
    async (status) => {
      const persistProjection = vi.fn()
      const prnRepository = { findById: vi.fn(), persistProjection }
      const ledgerRepository = buildSeededLedgerRepository()
      const appendEvents = vi.spyOn(ledgerRepository, 'appendEvents')

      await expect(
        callUpdate({
          prnRepository,
          ledgerRepository,
          organisationReadRepository: buildOrganisationReadRepository({
            status
          }),
          providedPrn: buildPrn({
            status: {
              currentStatus: PRN_STATUS.AWAITING_AUTHORISATION,
              history: []
            }
          }),
          newStatus: PRN_STATUS.AWAITING_ACCEPTANCE,
          actor: PRN_ACTOR.SIGNATORY
        })
      ).rejects.toThrow(AccreditationStatusError)

      expect(appendEvents).not.toHaveBeenCalled()
      expect(persistProjection).not.toHaveBeenCalled()
    }
  )

  it('appends the credit event before persisting the projection when cancelling an issued PRN', async () => {
    const persistProjection = vi
      .fn()
      .mockImplementation(async ({ projection }) => projection)
    const prnRepository = { findById: vi.fn(), persistProjection }
    const ledgerRepository = buildSeededLedgerRepository()
    const appendEvents = vi.spyOn(ledgerRepository, 'appendEvents')

    await callUpdate({
      prnRepository,
      ledgerRepository,
      organisationReadRepository: buildOrganisationReadRepository(),
      providedPrn: buildPrn({
        status: {
          currentStatus: PRN_STATUS.AWAITING_CANCELLATION,
          issued: { at: EVENT_AT, by: USER },
          history: []
        },
        lastAppliedEventNumber: SEED_NUMBER
      }),
      newStatus: PRN_STATUS.CANCELLED,
      actor: PRN_ACTOR.SIGNATORY
    })

    expect(appendEvents.mock.invocationCallOrder[0]).toBeLessThan(
      persistProjection.mock.invocationCallOrder[0]
    )
    expect(persistProjection).toHaveBeenCalledWith(
      expect.objectContaining({
        projection: expect.objectContaining({
          lastAppliedEventNumber: APPENDED_WATERMARK
        })
      })
    )
  })

  it('leaves the appended event in place when persistProjection fails on creation', async () => {
    const persistProjection = vi
      .fn()
      .mockRejectedValue(new Error('doc write failed'))
    const prnRepository = { findById: vi.fn(), persistProjection }
    const laggingStores = createLaggingStores()
    const ledgerRepository = buildSeededLedgerRepository(laggingStores)

    await expect(
      callUpdate({
        prnRepository,
        ledgerRepository,
        organisationReadRepository: buildOrganisationReadRepository(),
        providedPrn: buildPrn({
          status: { currentStatus: PRN_STATUS.DRAFT, history: [] }
        }),
        newStatus: PRN_STATUS.AWAITING_AUTHORISATION,
        actor: PRN_ACTOR.REPROCESSOR_EXPORTER
      })
    ).rejects.toThrow('doc write failed')

    await laggingStores.settled()
    const { value: all } = await ledgerRepository.findAllInLedger(LEDGER)
    expect(all).toHaveLength(2)
    expect(all.at(-1)?.kind).toBe(LEDGER_EVENT_KIND.PRN_CREATED)
  })

  it('retries issuance on a PrnNumberConflictError and persists on the second attempt', async () => {
    const persistProjection = vi
      .fn()
      .mockImplementationOnce(async () => {
        const { PrnNumberConflictError } =
          await import('#packaging-recycling-notes/repository/port.js')
        throw new PrnNumberConflictError('ER2600001')
      })
      .mockImplementation(async ({ projection }) => projection)
    const prnRepository = { findById: vi.fn(), persistProjection }
    const laggingStores = createLaggingStores()
    const ledgerRepository = buildSeededLedgerRepository(laggingStores)

    await callUpdate({
      prnRepository,
      ledgerRepository,
      organisationReadRepository: buildOrganisationReadRepository(),
      providedPrn: buildPrn({
        status: {
          currentStatus: PRN_STATUS.AWAITING_AUTHORISATION,
          history: []
        }
      }),
      newStatus: PRN_STATUS.AWAITING_ACCEPTANCE,
      actor: PRN_ACTOR.SIGNATORY
    })

    // Two number reservations, then the projection persist that follows the
    // appended event.
    expect(persistProjection).toHaveBeenCalledTimes(3)

    const { prnNumber } = persistProjection.mock.calls[1][0].projection
    await laggingStores.settled()
    const issueEvent = (await ledgerRepository.findLedgerHead(LEDGER)).value
      ?.latest
    expect(issueEvent?.payload).toEqual({
      prnId: PRN_ID,
      amount: TONNAGE,
      prnNumber
    })
  })

  it('throws after exhausting every PRN number suffix retry on issuance', async () => {
    const { PrnNumberConflictError } =
      await import('#packaging-recycling-notes/repository/port.js')
    const persistProjection = vi
      .fn()
      .mockRejectedValue(new PrnNumberConflictError('ER2600001'))
    const prnRepository = { findById: vi.fn(), persistProjection }
    const laggingStores = createLaggingStores()
    const ledgerRepository = buildSeededLedgerRepository(laggingStores)

    await expect(
      callUpdate({
        prnRepository,
        ledgerRepository,
        organisationReadRepository: buildOrganisationReadRepository(),
        providedPrn: buildPrn({
          status: {
            currentStatus: PRN_STATUS.AWAITING_AUTHORISATION,
            history: []
          }
        }),
        newStatus: PRN_STATUS.AWAITING_ACCEPTANCE,
        actor: PRN_ACTOR.SIGNATORY
      })
    ).rejects.toThrow(/Unable to generate unique PRN number/)

    // Numbering runs first, so exhausting every suffix announces no issuance.
    await laggingStores.settled()
    const { value: all } = await ledgerRepository.findAllInLedger(LEDGER)
    expect(all).toHaveLength(1)
    expect(all.at(-1)?.number).toBe(SEED_NUMBER)
  })

  it('throws Boom.badImplementation when the number write returns null on issuance', async () => {
    const persistProjection = vi.fn().mockResolvedValue(null)
    const prnRepository = { findById: vi.fn(), persistProjection }
    const ledgerRepository = buildSeededLedgerRepository()

    await expect(
      callUpdate({
        prnRepository,
        ledgerRepository,
        organisationReadRepository: buildOrganisationReadRepository(),
        providedPrn: buildPrn({
          status: {
            currentStatus: PRN_STATUS.AWAITING_AUTHORISATION,
            history: []
          }
        }),
        newStatus: PRN_STATUS.AWAITING_ACCEPTANCE,
        actor: PRN_ACTOR.SIGNATORY
      })
    ).rejects.toThrow(/Failed to write the PRN's number/)
  })

  it('throws Boom.badImplementation when persistProjection returns null on a non-issuance ledger write', async () => {
    const persistProjection = vi.fn().mockResolvedValue(null)
    const prnRepository = { findById: vi.fn(), persistProjection }
    const ledgerRepository = buildSeededLedgerRepository()

    await expect(
      callUpdate({
        prnRepository,
        ledgerRepository,
        organisationReadRepository: buildOrganisationReadRepository(),
        providedPrn: buildPrn({
          status: {
            currentStatus: PRN_STATUS.AWAITING_CANCELLATION,
            history: []
          }
        }),
        newStatus: PRN_STATUS.CANCELLED,
        actor: PRN_ACTOR.SIGNATORY
      })
    ).rejects.toThrow(/Failed to persist PRN projection/)
  })

  it('announces no issuance when the note cannot take its number', async () => {
    const persistProjection = vi
      .fn()
      .mockRejectedValue(new Error('doc write failed'))
    const prnRepository = { findById: vi.fn(), persistProjection }
    const laggingStores = createLaggingStores()
    const ledgerRepository = buildSeededLedgerRepository(laggingStores)

    await expect(
      callUpdate({
        prnRepository,
        ledgerRepository,
        organisationReadRepository: buildOrganisationReadRepository(),
        providedPrn: buildPrn({
          status: {
            currentStatus: PRN_STATUS.AWAITING_AUTHORISATION,
            history: []
          }
        }),
        newStatus: PRN_STATUS.AWAITING_ACCEPTANCE,
        actor: PRN_ACTOR.SIGNATORY
      })
    ).rejects.toThrow('doc write failed')

    await laggingStores.settled()
    const { value: all } = await ledgerRepository.findAllInLedger(LEDGER)
    expect(all).toHaveLength(1)
    expect(all.at(-1)?.number).toBe(SEED_NUMBER)
  })

  it('leaves the issued note holding its number when persistProjection fails after the append', async () => {
    const persistProjection = vi
      .fn()
      .mockImplementationOnce(async ({ projection }) => projection)
      .mockRejectedValue(new Error('doc write failed'))
    const prnRepository = { findById: vi.fn(), persistProjection }
    const laggingStores = createLaggingStores()
    const ledgerRepository = buildSeededLedgerRepository(laggingStores)

    await expect(
      callUpdate({
        prnRepository,
        ledgerRepository,
        organisationReadRepository: buildOrganisationReadRepository(),
        providedPrn: buildPrn({
          status: {
            currentStatus: PRN_STATUS.AWAITING_AUTHORISATION,
            history: []
          }
        }),
        newStatus: PRN_STATUS.AWAITING_ACCEPTANCE,
        actor: PRN_ACTOR.SIGNATORY
      })
    ).rejects.toThrow('doc write failed')

    await laggingStores.settled()
    const { value: all } = await ledgerRepository.findAllInLedger(LEDGER)
    expect(all).toHaveLength(2)
    expect(all.at(-1)?.kind).toBe(LEDGER_EVENT_KIND.PRN_ISSUED)
    expect(persistProjection.mock.calls[0]?.[0].projection.prnNumber).toEqual(
      expect.any(String)
    )
  })

  it('recovers an accepted December-waste obligation year from the stream when projection persistence fails', async () => {
    const storedPrn = buildPrn({
      version: 1,
      isDecemberWaste: true,
      lastAppliedEventNumber: SEED_NUMBER,
      status: {
        currentStatus: PRN_STATUS.AWAITING_ACCEPTANCE,
        history: []
      }
    })
    const laggingStores = createLaggingStores()
    const packagingRecyclingNotesRepository =
      createInMemoryPackagingRecyclingNotesRepository(
        [storedPrn],
        [],
        laggingStores
      )(buildLogger())
    const prnRepository = {
      findById: packagingRecyclingNotesRepository.findById,
      persistProjection: vi
        .fn()
        .mockRejectedValue(new Error('doc write failed'))
    }
    const ledgerRepository = buildSeededLedgerRepository(laggingStores)

    await expect(
      callUpdate({
        prnRepository,
        ledgerRepository,
        organisationReadRepository: buildOrganisationReadRepository(),
        providedPrn: storedPrn,
        newStatus: PRN_STATUS.ACCEPTED,
        actor: PRN_ACTOR.PRODUCER,
        obligationYear: toYear(2027)
      })
    ).rejects.toThrow('doc write failed')

    await laggingStores.settled()
    const recovered = await getProjectedPrnById({
      packagingRecyclingNotesRepository,
      ledgerRepository,
      prnId: PRN_ID
    })

    expect(recovered).toEqual(
      expect.objectContaining({
        obligationYear: toYear(2027),
        lastAppliedEventNumber: APPENDED_WATERMARK,
        status: expect.objectContaining({ currentStatus: PRN_STATUS.ACCEPTED })
      })
    )
  })
})

describe('updatePrnStatus composes the read fold with the real CAS-enforcing repository', () => {
  it('accepts a PRN whose stored document trails the stream without a version conflict', async () => {
    const storedPrn = buildPrn({
      prnNumber: PRN_NUMBER,
      version: 1,
      lastAppliedEventNumber: 1,
      status: {
        currentStatus: PRN_STATUS.AWAITING_AUTHORISATION,
        currentStatusAt: EVENT_AT,
        history: []
      }
    })
    const {
      laggingStores,
      packagingRecyclingNotesRepository,
      ledgerRepository
    } = buildLedgerRepositories(storedPrn, [
      buildLedgerEvent(LEDGER_EVENT_KIND.PRN_CREATED, 1),
      buildLedgerEvent(LEDGER_EVENT_KIND.PRN_ISSUED, 2)
    ])

    const projected = await getProjectedPrnByNumber({
      packagingRecyclingNotesRepository,
      ledgerRepository,
      prnNumber: PRN_NUMBER
    })
    expect(projected?.status.currentStatus).toBe(PRN_STATUS.AWAITING_ACCEPTANCE)

    const accepted = await callUpdate({
      prnRepository: packagingRecyclingNotesRepository,
      ledgerRepository,
      organisationReadRepository: buildOrganisationReadRepository(),
      providedPrn: projected,
      newStatus: PRN_STATUS.ACCEPTED,
      actor: PRN_ACTOR.PRODUCER
    })

    expect(accepted.status.currentStatus).toBe(PRN_STATUS.ACCEPTED)

    await laggingStores.settled()
    const reread = await packagingRecyclingNotesRepository.findById(PRN_ID)
    expect(reread?.status.currentStatus).toBe(PRN_STATUS.ACCEPTED)
    expect(reread?.version).toBe(2)
  })
})
