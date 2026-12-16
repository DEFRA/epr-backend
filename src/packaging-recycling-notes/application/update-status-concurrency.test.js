import { describe, it, expect, vi } from 'vitest'

import {
  PRN_STATUS,
  PRN_ACTOR,
  AccreditationStatusError,
  StatusConflictError
} from '#packaging-recycling-notes/domain/model.js'
import { ACCREDITATION_STATUS } from '#domain/organisations/model.js'
import { createInMemoryPackagingRecyclingNotesRepository } from '#packaging-recycling-notes/repository/inmemory.js'
import {
  buildLedgerEvent,
  buildPrnAcceptedEvent,
  buildPrnCancelledAfterIssueEvent,
  buildPrnCreatedEvent,
  buildPrnCreationCancelledEvent,
  buildPrnIssuedEvent,
  buildPrnRejectedEvent,
  createInMemoryLedgerRepository
} from '#waste-balances/test-support.js'
import { LedgerSlotConflictError } from '#waste-balances/repository/ledger-port.js'
import { PRN_VERSION_CONFLICT } from '#packaging-recycling-notes/repository/port.js'
import {
  LEDGER_EVENT_KIND,
  POOL
} from '#waste-balances/repository/ledger-schema.js'
import { readLedger } from '#waste-balances/application/read-ledger.js'
import {
  toAccreditationNumber,
  toOrganisationNumber,
  toRegistrationNumber
} from '#domain/organisations/numbers.js'
import {
  PRN_YEAR,
  buildAccreditationSnapshot,
  buildDraftPrn,
  buildAwaitingAuthorisationPrn,
  buildAwaitingAcceptancePrn,
  pinClockWithinPrnYear
} from '#packaging-recycling-notes/repository/contract/test-data.js'
import { readRepositoryHolding } from './issuing-accreditation-test-helpers.js'

vi.mock('./metrics.js', () => ({
  prnMetrics: {
    recordStatusTransition: vi.fn().mockResolvedValue(undefined)
  }
}))

const { updatePrnStatus: updatePrnStatusUntyped } =
  await import('./update-status.js')
const updatePrnStatus =
  /** @type {typeof import('./update-status.js').updatePrnStatus} */ (
    updatePrnStatusUntyped
  )

const noopLogger = () => ({
  info: vi.fn(),
  error: vi.fn(),
  warn: vi.fn(),
  debug: vi.fn(),
  trace: vi.fn(),
  fatal: vi.fn(),
  child: vi.fn()
})

const PRN_ID = '507f1f77bcf86cd799439011'
const SECOND_PRN_ID = '507f1f77bcf86cd799439012'
// The ledger under test.
const LEDGER = {
  organisationNumber: toOrganisationNumber('500123'),
  registrationNumber: toRegistrationNumber('R26ER5001230456PA'),
  accreditationNumber: toAccreditationNumber('A26ER5001230456PA'),
  year: PRN_YEAR
}
const TONNAGE = 50
const RINGFENCED_AVAILABLE = 950
const ISSUED_AMOUNT = 950

/** @type {Partial<import('#packaging-recycling-notes/domain/model.js').PackagingRecyclingNote>} */
const PRN_BASE = {
  id: PRN_ID,
  organisation: {
    organisationNumber: LEDGER.organisationNumber,
    name: 'Test Reprocessor',
    tradingName: 'Trading Name'
  },
  registration: { registrationNumber: LEDGER.registrationNumber },
  accreditation: buildAccreditationSnapshot({
    accreditationNumber: LEDGER.accreditationNumber
  }),
  tonnage: TONNAGE
}

const buildDraftSeed = () =>
  /** @type {import('#packaging-recycling-notes/domain/model.js').PackagingRecyclingNote} */ (
    buildDraftPrn(PRN_BASE)
  )
const buildSecondIssuableSeed = () =>
  /** @type {import('#packaging-recycling-notes/domain/model.js').PackagingRecyclingNote} */ (
    buildAwaitingAuthorisationPrn({ ...PRN_BASE, id: SECOND_PRN_ID })
  )
const buildIssuableSeed = () =>
  /** @type {import('#packaging-recycling-notes/domain/model.js').PackagingRecyclingNote} */ (
    buildAwaitingAuthorisationPrn(PRN_BASE)
  )
const buildAwaitingAcceptanceSeed = () =>
  /** @type {import('#packaging-recycling-notes/domain/model.js').PackagingRecyclingNote} */ (
    buildAwaitingAcceptancePrn(PRN_BASE)
  )
const buildAwaitingCancellationSeed = () =>
  /** @type {import('#packaging-recycling-notes/domain/model.js').PackagingRecyclingNote} */ (
    buildAwaitingAcceptancePrn({
      ...PRN_BASE,
      status:
        /** @type {import('#packaging-recycling-notes/domain/model.js').PackagingRecyclingNote['status']} */ ({
          currentStatus: PRN_STATUS.AWAITING_CANCELLATION
        })
    })
  )

const STARTING_TOTAL = 1000

const buildBalanceSeed = (overrides = {}) => ({
  amount: STARTING_TOTAL,
  availableAmount: STARTING_TOTAL,
  ...overrides
})

/**
 * Seed the stream so the seeded balance resolves to its `amount` /
 * `availableAmount` on read.
 *
 * @param {import('#waste-balances/repository/ledger-port.js').WasteBalanceLedgerRepository} ledgerRepository
 * @param {import('#waste-balances/repository/ledger-schema.js').LedgerBalanceSnapshot} balanceSeed
 */
const seedClosingBalance = (ledgerRepository, balanceSeed) =>
  ledgerRepository.appendEvents([
    buildLedgerEvent({
      ...LEDGER,
      number: 1,
      closingBalance: balanceSeed
    })
  ])

/**
 * A ledger whose head moves mid-command: the first
 * `findLatestWithSubmissionInLedger`, the read a command folds from, lands a competing event before it
 * resolves. A ruling made after the fold sees that event; one made before it
 * does not.
 *
 * @param {import('#waste-balances/repository/ledger-port.js').WasteBalanceLedgerRepository} ledgerRepository
 * @param {import('#waste-balances/repository/ledger-port.js').LedgerEventInsert} competingEvent
 * @returns {import('#waste-balances/repository/ledger-port.js').WasteBalanceLedgerRepository}
 */
const withCompetingWriteDuringFold = (ledgerRepository, competingEvent) => {
  let landed = false

  return {
    ...ledgerRepository,
    findLatestWithSubmissionInLedger: async (ledgerId) => {
      if (!landed) {
        landed = true
        await ledgerRepository.appendEvents([competingEvent])
      }
      return ledgerRepository.findLatestWithSubmissionInLedger(ledgerId)
    }
  }
}

/**
 * A ledger whose reads of a note's events reach a secondary that has applied
 * only the events up to `applied`, while every other read reaches one that has
 * applied them all. A read that waits for a later event gets it.
 *
 * @param {import('#waste-balances/repository/ledger-port.js').WasteBalanceLedgerRepository} ledgerRepository
 * @param {number} applied
 * @returns {import('#waste-balances/repository/ledger-port.js').WasteBalanceLedgerRepository}
 */
const withNoteEventsLagging = (ledgerRepository, applied) => ({
  ...ledgerRepository,
  findEventsByPrnIdAfter: async (
    ledgerId,
    prnId,
    afterNumber,
    minimumNumber = 0
  ) => {
    const events = await ledgerRepository.findEventsByPrnIdAfter(
      ledgerId,
      prnId,
      afterNumber
    )
    return events.filter(
      ({ number }) => number <= Math.max(applied, minimumNumber)
    )
  }
})

/**
 * An accreditation suspended mid-command: approved when the request arrives,
 * suspended by the time the fold resolves. Only a check made against a read
 * taken after the fold sees the suspension, so this is the ordering the write
 * depends on rather than one the caller can arrange.
 *
 * @param {import('#waste-balances/repository/ledger-port.js').WasteBalanceLedgerRepository} ledgerRepository
 */
const withAccreditationSuspendedDuringFold = (ledgerRepository) => {
  /** @type {'approved' | 'suspended'} */
  let status = ACCREDITATION_STATUS.APPROVED

  return {
    ledgerRepository: {
      ...ledgerRepository,
      findLatestWithSubmissionInLedger: async (
        /** @type {import('#waste-balances/repository/ledger-schema.js').WasteBalanceLedgerId} */ ledgerId
      ) => {
        status = ACCREDITATION_STATUS.SUSPENDED
        return ledgerRepository.findLatestWithSubmissionInLedger(ledgerId)
      }
    },
    organisationReadRepository: {
      ...readRepositoryHolding(LEDGER),
      findByOrganisationNumberInYear: (
        /** @type {import('#domain/organisations/numbers.js').OrganisationNumber} */ organisationNumber,
        /** @type {import('#common/helpers/dates/year.js').Year} */ year
      ) =>
        readRepositoryHolding({
          ...LEDGER,
          status
        }).findByOrganisationNumberInYear(organisationNumber, year)
    }
  }
}

const buildOrganisationReadRepository = () => readRepositoryHolding(LEDGER)

const COMMITTED_EVENT_NUMBER = 2

/**
 * Whichever guard refuses the loser, exactly one writer commits: the stream
 * holds a single event past the seed, and the PRN document — persisted only by
 * the winner — reflects that one transition.
 *
 * @param {PromiseSettledResult<unknown>[]} results
 * @param {import('#waste-balances/repository/ledger-port.js').WasteBalanceLedgerRepository} ledgerRepository
 * @param {import('#packaging-recycling-notes/repository/port.js').PackagingRecyclingNotesRepository} prnRepository
 * @param {import('#packaging-recycling-notes/domain/model.js').PrnStatus} expectedStatus
 */
const expectOneCommittedTransition = async (
  results,
  ledgerRepository,
  prnRepository,
  expectedStatus
) => {
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)

  const latest = await ledgerRepository.findLatestInLedger(LEDGER)
  expect(latest?.number).toBe(COMMITTED_EVENT_NUMBER)

  const prn = await prnRepository.findById(PRN_ID)
  expect(prn?.status.currentStatus).toBe(expectedStatus)
}

/**
 * On the ledger path concurrent writers serialise at the append-only stream
 * slot: the first writer claims the next slot, the second collides with a
 * LedgerSlotConflictError. The loser fails at the stream append, before
 * persisting anything.
 *
 * @param {PromiseSettledResult<unknown>[]} results
 * @param {import('#waste-balances/repository/ledger-port.js').WasteBalanceLedgerRepository} ledgerRepository
 * @param {import('#packaging-recycling-notes/repository/port.js').PackagingRecyclingNotesRepository} prnRepository
 * @param {import('#packaging-recycling-notes/domain/model.js').PrnStatus} expectedStatus
 */
const expectOneWinsOneStreamConflict = async (
  results,
  ledgerRepository,
  prnRepository,
  expectedStatus
) => {
  const rejected = results.filter((r) => r.status === 'rejected')

  expect(rejected).toHaveLength(1)
  expect(rejected[0].reason).toBeInstanceOf(LedgerSlotConflictError)

  await expectOneCommittedTransition(
    results,
    ledgerRepository,
    prnRepository,
    expectedStatus
  )
}

/**
 * Two issuances of the same note serialise a step earlier than the stream slot:
 * taking the note's number is a document write, so the second writer's stale
 * version is refused before it reaches the ledger at all.
 *
 * @param {PromiseSettledResult<unknown>[]} results
 * @param {import('#waste-balances/repository/ledger-port.js').WasteBalanceLedgerRepository} ledgerRepository
 * @param {import('#packaging-recycling-notes/repository/port.js').PackagingRecyclingNotesRepository} prnRepository
 * @param {import('#packaging-recycling-notes/domain/model.js').PrnStatus} expectedStatus
 */
const expectOneWinsOneDocumentConflict = async (
  results,
  ledgerRepository,
  prnRepository,
  expectedStatus
) => {
  const rejected = results.filter((r) => r.status === 'rejected')

  expect(rejected).toHaveLength(1)
  expect(rejected[0].reason?.data?.kind).toBe(PRN_VERSION_CONFLICT)

  await expectOneCommittedTransition(
    results,
    ledgerRepository,
    prnRepository,
    expectedStatus
  )
}

describe('updatePrnStatus concurrency', () => {
  pinClockWithinPrnYear()

  it('debits the waste balance only once when two issuances race for the same PRN', async () => {
    const prnFactory = createInMemoryPackagingRecyclingNotesRepository([
      buildIssuableSeed()
    ])
    const prnRepository = prnFactory(noopLogger())

    const balanceSeed = buildBalanceSeed()
    const ledgerRepository = createInMemoryLedgerRepository()()
    await seedClosingBalance(ledgerRepository, balanceSeed)
    const organisationReadRepository = buildOrganisationReadRepository()

    const issue = () =>
      updatePrnStatus({
        prnRepository,
        ledgerRepository,
        organisationReadRepository,
        prnEvents: { onCancelled: vi.fn().mockResolvedValue(undefined) },
        logger: noopLogger(),
        id: PRN_ID,
        accreditationNumbers: LEDGER,
        newStatus: PRN_STATUS.AWAITING_ACCEPTANCE,
        actor: PRN_ACTOR.SIGNATORY,
        user: { id: 'user-789', name: 'Test User' }
      })

    const results = await Promise.allSettled([issue(), issue()])

    await expectOneWinsOneDocumentConflict(
      results,
      ledgerRepository,
      prnRepository,
      PRN_STATUS.AWAITING_ACCEPTANCE
    )
  })

  it('credits the waste balance only once when two deletes race for an awaiting_authorisation PRN', async () => {
    const prnFactory = createInMemoryPackagingRecyclingNotesRepository([
      buildIssuableSeed()
    ])
    const prnRepository = prnFactory(noopLogger())

    const balanceSeed = buildBalanceSeed({
      availableAmount: RINGFENCED_AVAILABLE
    })
    const ledgerRepository = createInMemoryLedgerRepository()()
    await seedClosingBalance(ledgerRepository, balanceSeed)
    const organisationReadRepository = buildOrganisationReadRepository()

    const cancel = () =>
      updatePrnStatus({
        prnRepository,
        ledgerRepository,
        organisationReadRepository,
        prnEvents: { onCancelled: vi.fn().mockResolvedValue(undefined) },
        logger: noopLogger(),
        id: PRN_ID,
        accreditationNumbers: LEDGER,
        newStatus: PRN_STATUS.DELETED,
        actor: PRN_ACTOR.SIGNATORY,
        user: { id: 'user-789', name: 'Test User' }
      })

    const results = await Promise.allSettled([cancel(), cancel()])

    await expectOneWinsOneStreamConflict(
      results,
      ledgerRepository,
      prnRepository,
      PRN_STATUS.DELETED
    )
  })

  it('credits the waste balance only once when two cancels race for an awaiting_cancellation PRN', async () => {
    const prnFactory = createInMemoryPackagingRecyclingNotesRepository([
      buildAwaitingCancellationSeed()
    ])
    const prnRepository = prnFactory(noopLogger())

    const balanceSeed = buildBalanceSeed({
      availableAmount: RINGFENCED_AVAILABLE,
      amount: ISSUED_AMOUNT
    })
    const ledgerRepository = createInMemoryLedgerRepository()()
    await seedClosingBalance(ledgerRepository, balanceSeed)
    const organisationReadRepository = buildOrganisationReadRepository()

    const cancel = () =>
      updatePrnStatus({
        prnRepository,
        ledgerRepository,
        organisationReadRepository,
        prnEvents: { onCancelled: vi.fn().mockResolvedValue(undefined) },
        logger: noopLogger(),
        id: PRN_ID,
        accreditationNumbers: LEDGER,
        newStatus: PRN_STATUS.CANCELLED,
        actor: PRN_ACTOR.SIGNATORY,
        user: { id: 'user-789', name: 'Test User' }
      })

    const results = await Promise.allSettled([cancel(), cancel()])

    await expectOneWinsOneStreamConflict(
      results,
      ledgerRepository,
      prnRepository,
      PRN_STATUS.CANCELLED
    )
  })

  it('refuses a cancellation whose event is already on the ledger but not yet projected', async () => {
    const prnFactory = createInMemoryPackagingRecyclingNotesRepository([
      buildAwaitingCancellationSeed()
    ])
    const prnRepository = prnFactory(noopLogger())

    const balanceSeed = buildBalanceSeed({
      availableAmount: RINGFENCED_AVAILABLE,
      amount: ISSUED_AMOUNT
    })
    const ledgerRepository = createInMemoryLedgerRepository()()
    await seedClosingBalance(ledgerRepository, balanceSeed)

    // The cancellation already committed its ledger event and then died before
    // persisting the projection, so the document still reads
    // awaiting_cancellation while the credit is banked.
    await ledgerRepository.appendEvents([
      buildPrnCancelledAfterIssueEvent({
        ...LEDGER,
        number: 2,
        payload: { prnId: PRN_ID, amount: TONNAGE },
        openingBalance: {
          amount: ISSUED_AMOUNT,
          availableAmount: RINGFENCED_AVAILABLE
        },
        closingBalance: {
          amount: ISSUED_AMOUNT + TONNAGE,
          availableAmount: RINGFENCED_AVAILABLE + TONNAGE
        }
      })
    ])

    await expect(
      updatePrnStatus({
        prnRepository,
        ledgerRepository,
        organisationReadRepository: buildOrganisationReadRepository(),
        prnEvents: { onCancelled: vi.fn().mockResolvedValue(undefined) },
        logger: noopLogger(),
        id: PRN_ID,
        accreditationNumbers: LEDGER,
        newStatus: PRN_STATUS.CANCELLED,
        actor: PRN_ACTOR.SIGNATORY,
        user: { id: 'user-789', name: 'Test User' }
      })
    ).rejects.toBeInstanceOf(StatusConflictError)

    const latest = await ledgerRepository.findLatestInLedger(LEDGER)
    expect(latest?.number).toBe(2)
    expect(latest?.closingBalance).toEqual({
      amount: ISSUED_AMOUNT + TONNAGE,
      availableAmount: RINGFENCED_AVAILABLE + TONNAGE
    })
  })

  it('rules on the accreditation against a read taken after the fold, not before it', async () => {
    const prnFactory = createInMemoryPackagingRecyclingNotesRepository([
      buildIssuableSeed()
    ])
    const prnRepository = prnFactory(noopLogger())

    const seeded = createInMemoryLedgerRepository()()
    await seedClosingBalance(seeded, buildBalanceSeed())

    const { ledgerRepository, organisationReadRepository } =
      withAccreditationSuspendedDuringFold(seeded)

    await expect(
      updatePrnStatus({
        prnRepository,
        ledgerRepository,
        organisationReadRepository,
        prnEvents: { onCancelled: vi.fn().mockResolvedValue(undefined) },
        logger: noopLogger(),
        id: PRN_ID,
        accreditationNumbers: LEDGER,
        newStatus: PRN_STATUS.AWAITING_ACCEPTANCE,
        actor: PRN_ACTOR.SIGNATORY,
        user: { id: 'user-789', name: 'Test User' }
      })
    ).rejects.toBeInstanceOf(AccreditationStatusError)

    const stored = await prnRepository.findById(PRN_ID)
    expect(stored?.status.currentStatus).toBe(PRN_STATUS.AWAITING_AUTHORISATION)
    expect(await ledgerRepository.findLatestInLedger(LEDGER)).toMatchObject({
      number: 1
    })
  })

  it('commits a cancellation the stream permits but the unprojected document does not', async () => {
    const prnFactory = createInMemoryPackagingRecyclingNotesRepository([
      buildAwaitingAcceptanceSeed()
    ])
    const prnRepository = prnFactory(noopLogger())

    const ledgerRepository = createInMemoryLedgerRepository()()
    await seedClosingBalance(ledgerRepository, {
      amount: ISSUED_AMOUNT,
      availableAmount: RINGFENCED_AVAILABLE
    })

    // The producer's rejection reached the stream but not the document, so the
    // document still reads awaiting_acceptance while the PRN is really
    // awaiting_cancellation — a status the signatory may cancel from.
    await ledgerRepository.appendEvents([
      buildPrnRejectedEvent({
        ...LEDGER,
        number: 2,
        payload: { prnId: PRN_ID, amount: TONNAGE },
        openingBalance: {
          amount: ISSUED_AMOUNT,
          availableAmount: RINGFENCED_AVAILABLE
        },
        closingBalance: {
          amount: ISSUED_AMOUNT,
          availableAmount: RINGFENCED_AVAILABLE
        }
      })
    ])

    const cancelled = await updatePrnStatus({
      prnRepository,
      ledgerRepository,
      organisationReadRepository: buildOrganisationReadRepository(),
      prnEvents: { onCancelled: vi.fn().mockResolvedValue(undefined) },
      logger: noopLogger(),
      id: PRN_ID,
      accreditationNumbers: LEDGER,
      newStatus: PRN_STATUS.CANCELLED,
      actor: PRN_ACTOR.SIGNATORY,
      user: { id: 'user-789', name: 'Test User' }
    })

    expect(cancelled.status.currentStatus).toBe(PRN_STATUS.CANCELLED)
    // The rejection the document had not seen is projected too, not skipped
    // over by the cancellation that followed it.
    expect(cancelled.status.rejected).toBeDefined()

    const latest = await ledgerRepository.findLatestInLedger(LEDGER)
    expect(latest?.number).toBe(3)
    expect(latest?.closingBalance).toEqual({
      amount: ISSUED_AMOUNT + TONNAGE,
      availableAmount: RINGFENCED_AVAILABLE + TONNAGE
    })
  })

  it('rules on the transition against the head the command folded, not an earlier one', async () => {
    const prnFactory = createInMemoryPackagingRecyclingNotesRepository([
      buildAwaitingAcceptanceSeed()
    ])
    const prnRepository = prnFactory(noopLogger())

    const ledgerRepository = createInMemoryLedgerRepository()()
    await seedClosingBalance(ledgerRepository, {
      amount: ISSUED_AMOUNT,
      availableAmount: RINGFENCED_AVAILABLE
    })

    // The producer's acceptance lands while this command is folding: it is not
    // on the ledger when the request arrives, and is by the time the fold
    // resolves. Only a ruling taken after the fold can see it, so this is the
    // ordering the write depends on rather than one the caller can arrange.
    const racingLedger = withCompetingWriteDuringFold(
      ledgerRepository,
      buildPrnAcceptedEvent({
        ...LEDGER,
        number: 2,
        payload: { prnId: PRN_ID, amount: TONNAGE },
        openingBalance: {
          amount: ISSUED_AMOUNT,
          availableAmount: RINGFENCED_AVAILABLE
        },
        closingBalance: {
          amount: ISSUED_AMOUNT,
          availableAmount: RINGFENCED_AVAILABLE
        }
      })
    )

    await expect(
      updatePrnStatus({
        prnRepository,
        ledgerRepository: racingLedger,
        organisationReadRepository: buildOrganisationReadRepository(),
        prnEvents: { onCancelled: vi.fn().mockResolvedValue(undefined) },
        logger: noopLogger(),
        id: PRN_ID,
        accreditationNumbers: LEDGER,
        newStatus: PRN_STATUS.ACCEPTED,
        actor: PRN_ACTOR.PRODUCER,
        user: { id: 'user-789', name: 'Test User' }
      })
    ).rejects.toBeInstanceOf(StatusConflictError)

    // A second acceptance would have taken slot 3 with every guard satisfied.
    const all = await ledgerRepository.findAllInLedger(LEDGER)
    expect(all).toHaveLength(2)
    expect(all[1].kind).toBe(LEDGER_EVENT_KIND.PRN_ACCEPTED)
  })

  it('refuses a discard whose creation event is already on the ledger but not yet projected', async () => {
    const prnFactory = createInMemoryPackagingRecyclingNotesRepository([
      buildDraftSeed()
    ])
    const prnRepository = prnFactory(noopLogger())

    const ledgerRepository = createInMemoryLedgerRepository()()
    await seedClosingBalance(ledgerRepository, {
      amount: STARTING_TOTAL,
      availableAmount: STARTING_TOTAL
    })

    // Creation banked its ringfence on the stream but never projected, so the
    // document still reads draft — a status a discard is legal from, and the
    // real status is not.
    await ledgerRepository.appendEvents([
      buildPrnCreatedEvent({
        ...LEDGER,
        number: 2,
        payload: { prnId: PRN_ID, amount: TONNAGE },
        openingBalance: {
          amount: STARTING_TOTAL,
          availableAmount: STARTING_TOTAL
        },
        closingBalance: {
          amount: STARTING_TOTAL,
          availableAmount: STARTING_TOTAL - TONNAGE
        }
      })
    ])

    await expect(
      updatePrnStatus({
        prnRepository,
        ledgerRepository,
        organisationReadRepository: buildOrganisationReadRepository(),
        prnEvents: { onCancelled: vi.fn().mockResolvedValue(undefined) },
        logger: noopLogger(),
        id: PRN_ID,
        accreditationNumbers: LEDGER,
        newStatus: PRN_STATUS.DISCARDED,
        actor: PRN_ACTOR.REPROCESSOR_EXPORTER,
        user: { id: 'user-789', name: 'Test User' }
      })
    ).rejects.toBeInstanceOf(StatusConflictError)

    const stored = await prnRepository.findById(PRN_ID)
    expect(stored?.status.currentStatus).toBe(PRN_STATUS.DRAFT)
  })

  it('states the note number on the issuing event to a read landing as it commits', async () => {
    const prnFactory = createInMemoryPackagingRecyclingNotesRepository([
      buildIssuableSeed()
    ])
    const prnRepository = prnFactory(noopLogger())

    const committedLedger = createInMemoryLedgerRepository()()
    await seedClosingBalance(committedLedger, buildBalanceSeed())

    /** @type {import('#waste-balances/application/read-ledger.js').LedgerResource[]} */
    const reads = []
    const ledgerRepository = {
      ...committedLedger,
      appendEvents: async (
        /** @type {Parameters<typeof committedLedger.appendEvents>[0]} */ events
      ) => {
        const appended = await committedLedger.appendEvents(events)
        reads.push(await readLedger(committedLedger, prnRepository, LEDGER))
        return appended
      }
    }

    const issued = await updatePrnStatus({
      prnRepository,
      ledgerRepository,
      organisationReadRepository: buildOrganisationReadRepository(),
      prnEvents: { onCancelled: vi.fn().mockResolvedValue(undefined) },
      logger: noopLogger(),
      id: PRN_ID,
      accreditationNumbers: LEDGER,
      newStatus: PRN_STATUS.AWAITING_ACCEPTANCE,
      actor: PRN_ACTOR.SIGNATORY,
      user: { id: 'user-789', name: 'Test User' }
    })

    const issuingEvent = reads
      .flatMap((read) => read.events)
      .find((event) => event.kind === LEDGER_EVENT_KIND.PRN_ISSUED)

    expect(issuingEvent).toBeDefined()
    expect(issued.prnNumber).toEqual(expect.any(String))
    expect(issuingEvent?.prn?.prnNumber).toBe(issued.prnNumber)
  })

  it('lets only one of two notes issuing at once onto the ledger', async () => {
    const prnFactory = createInMemoryPackagingRecyclingNotesRepository([
      buildIssuableSeed(),
      buildSecondIssuableSeed()
    ])
    const prnRepository = prnFactory(noopLogger())

    const ledgerRepository = createInMemoryLedgerRepository()()
    await seedClosingBalance(ledgerRepository, buildBalanceSeed())
    const organisationReadRepository = buildOrganisationReadRepository()

    const issue = (/** @type {string} */ id) =>
      updatePrnStatus({
        prnRepository,
        ledgerRepository,
        organisationReadRepository,
        prnEvents: { onCancelled: vi.fn().mockResolvedValue(undefined) },
        logger: noopLogger(),
        id,
        accreditationNumbers: LEDGER,
        newStatus: PRN_STATUS.AWAITING_ACCEPTANCE,
        actor: PRN_ACTOR.SIGNATORY,
        user: { id: 'user-789', name: 'Test User' }
      })

    const results = await Promise.allSettled([
      issue(PRN_ID),
      issue(SECOND_PRN_ID)
    ])

    const fulfilled = results.filter((r) => r.status === 'fulfilled')
    const rejected = results.filter((r) => r.status === 'rejected')
    expect(rejected).toHaveLength(1)
    expect(rejected[0].reason).toBeInstanceOf(LedgerSlotConflictError)
    expect(fulfilled).toHaveLength(1)
    expect(fulfilled[0].value.status.currentStatus).toBe(
      PRN_STATUS.AWAITING_ACCEPTANCE
    )

    const events = await ledgerRepository.findAllInLedger(LEDGER)
    expect(
      events.filter((event) => event.kind === LEDGER_EVENT_KIND.PRN_ISSUED)
    ).toHaveLength(1)

    // Both notes took a number before reaching the ledger.
    const notes = await Promise.all([
      prnRepository.findById(PRN_ID),
      prnRepository.findById(SECOND_PRN_ID)
    ])
    expect(notes.map((note) => note?.prnNumber)).toEqual([
      expect.any(String),
      expect.any(String)
    ])
    expect(notes[0]?.prnNumber).not.toBe(notes[1]?.prnNumber)

    // The refused note keeps its number for its next attempt.
    const refusedIndex =
      notes[0]?.status.currentStatus === PRN_STATUS.AWAITING_AUTHORISATION
        ? 0
        : 1
    const reissued = await issue(refusedIndex === 0 ? PRN_ID : SECOND_PRN_ID)

    expect(reissued.status.currentStatus).toBe(PRN_STATUS.AWAITING_ACCEPTANCE)
    expect(reissued.prnNumber).toBe(notes[refusedIndex]?.prnNumber)

    const afterRetry = await ledgerRepository.findAllInLedger(LEDGER)
    expect(
      afterRetry.filter((event) => event.kind === LEDGER_EVENT_KIND.PRN_ISSUED)
    ).toHaveLength(2)
  })

  it.each([
    {
      transition: 'raise',
      seed: buildDraftSeed,
      committedEvent: buildPrnCreatedEvent,
      newStatus: PRN_STATUS.AWAITING_AUTHORISATION,
      actor: PRN_ACTOR.SIGNATORY
    },
    {
      transition: 'deletion',
      seed: buildIssuableSeed,
      committedEvent: buildPrnCreationCancelledEvent,
      newStatus: PRN_STATUS.DELETED,
      actor: PRN_ACTOR.SIGNATORY
    },
    {
      transition: 'issue',
      seed: () => ({ ...buildIssuableSeed(), prnNumber: 'ER2600001' }),
      committedEvent: buildPrnIssuedEvent,
      newStatus: PRN_STATUS.AWAITING_ACCEPTANCE,
      actor: PRN_ACTOR.SIGNATORY
    },
    {
      transition: 'acceptance',
      seed: buildAwaitingAcceptanceSeed,
      committedEvent: buildPrnAcceptedEvent,
      newStatus: PRN_STATUS.ACCEPTED,
      actor: PRN_ACTOR.PRODUCER
    },
    {
      transition: 'cancellation',
      seed: buildAwaitingCancellationSeed,
      committedEvent: buildPrnCancelledAfterIssueEvent,
      newStatus: PRN_STATUS.CANCELLED,
      actor: PRN_ACTOR.SIGNATORY
    }
  ])(
    "refuses a second $transition when the read of the note's events lags the balance",
    async ({ seed, committedEvent, newStatus, actor }) => {
      const prnRepository = createInMemoryPackagingRecyclingNotesRepository([
        seed()
      ])(noopLogger())

      const ledgerRepository = createInMemoryLedgerRepository()()
      const balance = buildBalanceSeed()
      await seedClosingBalance(ledgerRepository, balance)

      // The first request's event is on the ledger and its note write is not.
      await ledgerRepository.appendEvents([
        committedEvent({
          ...LEDGER,
          number: 2,
          payload: { prnId: PRN_ID, amount: TONNAGE },
          openingBalance: balance,
          closingBalance: balance
        })
      ])

      await expect(
        updatePrnStatus({
          prnRepository,
          ledgerRepository: withNoteEventsLagging(ledgerRepository, 1),
          organisationReadRepository: buildOrganisationReadRepository(),
          prnEvents: { onCancelled: vi.fn().mockResolvedValue(undefined) },
          logger: noopLogger(),
          id: PRN_ID,
          accreditationNumbers: LEDGER,
          newStatus,
          actor,
          user: { id: 'user-789', name: 'Test User' }
        })
      ).rejects.toBeInstanceOf(StatusConflictError)

      expect(await ledgerRepository.findAllInLedger(LEDGER)).toHaveLength(2)
    }
  )

  it.each([
    {
      transition: 'issue',
      newStatus: PRN_STATUS.AWAITING_ACCEPTANCE,
      closingBalance: {
        amount: 950,
        availableAmount: 950,
        decemberAmount: 250,
        decemberAvailableAmount: 250
      }
    },
    {
      transition: 'deletion',
      newStatus: PRN_STATUS.DELETED,
      closingBalance: {
        amount: 1000,
        availableAmount: 1000,
        decemberAmount: 300,
        decemberAvailableAmount: 300
      }
    }
  ])(
    'moves the December portion with the total on the $transition of a December note whose raise event lags',
    async ({ newStatus, closingBalance }) => {
      const prnRepository = createInMemoryPackagingRecyclingNotesRepository([
        {
          ...buildIssuableSeed(),
          isDecemberWaste: true,
          lastAppliedEventNumber: 2
        }
      ])(noopLogger())

      const opening = {
        amount: 1000,
        availableAmount: 1000,
        decemberAmount: 300,
        decemberAvailableAmount: 300
      }
      const ledgerRepository = createInMemoryLedgerRepository()()
      await seedClosingBalance(ledgerRepository, opening)
      await ledgerRepository.appendEvents([
        buildPrnCreatedEvent({
          ...LEDGER,
          number: 2,
          payload: { prnId: PRN_ID, amount: TONNAGE, pool: POOL.DECEMBER },
          openingBalance: opening,
          closingBalance: {
            amount: 1000,
            availableAmount: 950,
            decemberAmount: 300,
            decemberAvailableAmount: 250
          }
        })
      ])

      await updatePrnStatus({
        prnRepository,
        ledgerRepository: withNoteEventsLagging(ledgerRepository, 1),
        organisationReadRepository: buildOrganisationReadRepository(),
        prnEvents: { onCancelled: vi.fn().mockResolvedValue(undefined) },
        logger: noopLogger(),
        id: PRN_ID,
        accreditationNumbers: LEDGER,
        newStatus,
        actor: PRN_ACTOR.SIGNATORY,
        user: { id: 'user-789', name: 'Test User' }
      })

      const latest = await ledgerRepository.findLatestInLedger(LEDGER)
      expect(latest?.closingBalance).toEqual(closingBalance)
    }
  )
})
