import { describe, it, expect, vi } from 'vitest'

import { createLaggingStores } from '#common/helpers/lagging-store.js'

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
const HELD_NUMBER = 'ER2600001'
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
 * @param {import('#common/helpers/lagging-store.js').LaggingStores} laggingStores
 * @param {import('#waste-balances/repository/ledger-schema.js').LedgerBalanceSnapshot} balanceSeed
 */
const seedClosingBalance = async (
  ledgerRepository,
  laggingStores,
  balanceSeed
) => {
  await ledgerRepository.appendEvents([
    buildLedgerEvent({
      ...LEDGER,
      number: 1,
      closingBalance: balanceSeed
    })
  ])
  await laggingStores.settled()
}

/**
 * A ledger whose head moves mid-command: the first `findLedgerHead`, the
 * read a command folds from, lands a competing event, and reads it, before it
 * resolves. A ruling made after the fold sees that event; one made before it
 * does not.
 *
 * @param {import('#waste-balances/repository/ledger-port.js').WasteBalanceLedgerRepository} ledgerRepository
 * @param {import('#common/helpers/lagging-store.js').LaggingStores} laggingStores
 * @param {import('#waste-balances/repository/ledger-port.js').LedgerEventInsert} competingEvent
 * @returns {import('#waste-balances/repository/ledger-port.js').WasteBalanceLedgerRepository}
 */
const withCompetingWriteDuringFold = (
  ledgerRepository,
  laggingStores,
  competingEvent
) => {
  let landed = false

  return {
    ...ledgerRepository,
    findLedgerHead: async (ledgerId, options) => {
      if (!landed) {
        landed = true
        await ledgerRepository.appendEvents([competingEvent])
        await laggingStores.settled()
      }
      return ledgerRepository.findLedgerHead(ledgerId, options)
    }
  }
}

/**
 * A ledger whose reads of a note's events reach a secondary that has applied
 * only the events up to `applied`, while every other read reaches one that has
 * applied them all. A read that waits for a later event gets it. The lagging
 * store has one secondary, so it cannot put a command's fold and its read of
 * the note's events on different secondaries.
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
    { minimumVersion = 0 } = {}
  ) => {
    const reached = Math.max(applied, minimumVersion)
    const { value } = await ledgerRepository.findEventsByPrnIdAfter(
      ledgerId,
      prnId,
      afterNumber
    )
    return {
      version: reached,
      value: value.filter(({ number }) => number <= reached)
    }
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
      /** @type {import('#waste-balances/repository/ledger-port.js').WasteBalanceLedgerRepository['findLedgerHead']} */
      findLedgerHead: async (ledgerId, options) => {
        status = ACCREDITATION_STATUS.SUSPENDED
        return ledgerRepository.findLedgerHead(ledgerId, options)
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

/**
 * A PRN repository holding `seeds`, whose reads lag its writes until the test
 * releases its lagging stores.
 *
 * @param {...import('#packaging-recycling-notes/domain/model.js').PackagingRecyclingNote} seeds
 */
const prnRepositoryHolding = (...seeds) => {
  const laggingStores = createLaggingStores()
  const prnRepository = createInMemoryPackagingRecyclingNotesRepository(
    seeds,
    [],
    laggingStores
  )(noopLogger())
  return { laggingStores, prnRepository }
}

/**
 * @typedef {ReturnType<typeof prnRepositoryHolding>} LaggingPrns
 */

const COMMITTED_EVENT_NUMBER = 2

/**
 * Whichever guard refuses the loser, exactly one writer commits: the stream
 * holds a single event past the seed, and the PRN document — persisted only by
 * the winner — reflects that one transition.
 *
 * @param {PromiseSettledResult<unknown>[]} results
 * @param {import('#waste-balances/repository/ledger-port.js').WasteBalanceLedgerRepository} ledgerRepository
 * @param {LaggingPrns} prns
 * @param {import('#packaging-recycling-notes/domain/model.js').PrnStatus} expectedStatus
 */
const expectOneCommittedTransition = async (
  results,
  ledgerRepository,
  { laggingStores, prnRepository },
  expectedStatus
) => {
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)

  await laggingStores.settled()
  const latest = (await ledgerRepository.findLedgerHead(LEDGER)).value?.latest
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
 * @param {LaggingPrns} prns
 * @param {import('#packaging-recycling-notes/domain/model.js').PrnStatus} expectedStatus
 */
const expectOneWinsOneStreamConflict = async (
  results,
  ledgerRepository,
  prns,
  expectedStatus
) => {
  const rejected = results.filter((r) => r.status === 'rejected')

  expect(rejected).toHaveLength(1)
  expect(rejected[0].reason).toBeInstanceOf(LedgerSlotConflictError)

  await expectOneCommittedTransition(
    results,
    ledgerRepository,
    prns,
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
 * @param {LaggingPrns} prns
 * @param {import('#packaging-recycling-notes/domain/model.js').PrnStatus} expectedStatus
 */
const expectOneWinsOneDocumentConflict = async (
  results,
  ledgerRepository,
  prns,
  expectedStatus
) => {
  const rejected = results.filter((r) => r.status === 'rejected')

  expect(rejected).toHaveLength(1)
  expect(rejected[0].reason?.data?.kind).toBe(PRN_VERSION_CONFLICT)

  await expectOneCommittedTransition(
    results,
    ledgerRepository,
    prns,
    expectedStatus
  )
}

describe('updatePrnStatus concurrency', () => {
  pinClockWithinPrnYear()

  it('debits the waste balance only once when two issuances race for the same PRN', async () => {
    const prns = prnRepositoryHolding(buildIssuableSeed())
    const { prnRepository } = prns

    const balanceSeed = buildBalanceSeed()
    const ledgerRepository = createInMemoryLedgerRepository(
      [],
      prns.laggingStores
    )()
    await seedClosingBalance(ledgerRepository, prns.laggingStores, balanceSeed)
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
      prns,
      PRN_STATUS.AWAITING_ACCEPTANCE
    )

    const stored = await prnRepository.findById(PRN_ID)
    const issueEvents = (
      await ledgerRepository.findAllInLedger(LEDGER)
    ).value.filter((event) => event.kind === LEDGER_EVENT_KIND.PRN_ISSUED)
    expect(stored?.prnNumber).toEqual(expect.any(String))
    expect(issueEvents.map(({ payload }) => payload)).toEqual([
      expect.objectContaining({ prnNumber: stored?.prnNumber })
    ])
  })

  it('credits the waste balance only once when two deletes race for an awaiting_authorisation PRN', async () => {
    const prns = prnRepositoryHolding(buildIssuableSeed())
    const { prnRepository } = prns

    const balanceSeed = buildBalanceSeed({
      availableAmount: RINGFENCED_AVAILABLE
    })
    const ledgerRepository = createInMemoryLedgerRepository(
      [],
      prns.laggingStores
    )()
    await seedClosingBalance(ledgerRepository, prns.laggingStores, balanceSeed)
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
      prns,
      PRN_STATUS.DELETED
    )
  })

  it('credits the waste balance only once when two cancels race for an awaiting_cancellation PRN', async () => {
    const prns = prnRepositoryHolding(buildAwaitingCancellationSeed())
    const { prnRepository } = prns

    const balanceSeed = buildBalanceSeed({
      availableAmount: RINGFENCED_AVAILABLE,
      amount: ISSUED_AMOUNT
    })
    const ledgerRepository = createInMemoryLedgerRepository(
      [],
      prns.laggingStores
    )()
    await seedClosingBalance(ledgerRepository, prns.laggingStores, balanceSeed)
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
      prns,
      PRN_STATUS.CANCELLED
    )
  })

  it('refuses a cancellation whose event is already on the ledger but not yet projected', async () => {
    const { laggingStores, prnRepository } = prnRepositoryHolding(
      buildAwaitingCancellationSeed()
    )

    const balanceSeed = buildBalanceSeed({
      availableAmount: RINGFENCED_AVAILABLE,
      amount: ISSUED_AMOUNT
    })
    const ledgerRepository = createInMemoryLedgerRepository([], laggingStores)()
    await seedClosingBalance(ledgerRepository, laggingStores, balanceSeed)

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
    await laggingStores.settled()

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

    await laggingStores.settled()
    const latest = (await ledgerRepository.findLedgerHead(LEDGER)).value?.latest
    expect(latest?.number).toBe(2)
    expect(latest?.closingBalance).toEqual({
      amount: ISSUED_AMOUNT + TONNAGE,
      availableAmount: RINGFENCED_AVAILABLE + TONNAGE
    })
  })

  it('rules on the accreditation against a read taken after the fold, not before it', async () => {
    const { laggingStores, prnRepository } =
      prnRepositoryHolding(buildIssuableSeed())

    const seeded = createInMemoryLedgerRepository([], laggingStores)()
    await seedClosingBalance(seeded, laggingStores, buildBalanceSeed())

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

    await laggingStores.settled()
    const stored = await prnRepository.findById(PRN_ID)
    expect(stored?.status.currentStatus).toBe(PRN_STATUS.AWAITING_AUTHORISATION)
    expect(
      (await ledgerRepository.findLedgerHead(LEDGER)).value?.latest
    ).toMatchObject({
      number: 1
    })
  })

  it('commits a cancellation the stream permits but the unprojected document does not', async () => {
    const { laggingStores, prnRepository } = prnRepositoryHolding(
      buildAwaitingAcceptanceSeed()
    )

    const ledgerRepository = createInMemoryLedgerRepository([], laggingStores)()
    await seedClosingBalance(ledgerRepository, laggingStores, {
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
    await laggingStores.settled()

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

    await laggingStores.settled()
    const latest = (await ledgerRepository.findLedgerHead(LEDGER)).value?.latest
    expect(latest?.number).toBe(3)
    expect(latest?.closingBalance).toEqual({
      amount: ISSUED_AMOUNT + TONNAGE,
      availableAmount: RINGFENCED_AVAILABLE + TONNAGE
    })
  })

  it('rules on the transition against the head the command folded, not an earlier one', async () => {
    const { laggingStores, prnRepository } = prnRepositoryHolding(
      buildAwaitingAcceptanceSeed()
    )

    const ledgerRepository = createInMemoryLedgerRepository([], laggingStores)()
    await seedClosingBalance(ledgerRepository, laggingStores, {
      amount: ISSUED_AMOUNT,
      availableAmount: RINGFENCED_AVAILABLE
    })

    // The producer's acceptance lands while this command is folding: it is not
    // on the ledger when the request arrives, and is by the time the fold
    // resolves. Only a ruling taken after the fold can see it, so this is the
    // ordering the write depends on rather than one the caller can arrange.
    const racingLedger = withCompetingWriteDuringFold(
      ledgerRepository,
      laggingStores,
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
    await laggingStores.settled()
    const { value: all } = await ledgerRepository.findAllInLedger(LEDGER)
    expect(all).toHaveLength(2)
    expect(all[1].kind).toBe(LEDGER_EVENT_KIND.PRN_ACCEPTED)
  })

  it('refuses a discard whose creation event is already on the ledger but not yet projected', async () => {
    const { laggingStores, prnRepository } =
      prnRepositoryHolding(buildDraftSeed())

    const ledgerRepository = createInMemoryLedgerRepository([], laggingStores)()
    await seedClosingBalance(ledgerRepository, laggingStores, {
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
    await laggingStores.settled()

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

    await laggingStores.settled()
    const stored = await prnRepository.findById(PRN_ID)
    expect(stored?.status.currentStatus).toBe(PRN_STATUS.DRAFT)
  })

  it('states the note number on the issuing event to a read landing as it commits', async () => {
    const { laggingStores, prnRepository } =
      prnRepositoryHolding(buildIssuableSeed())

    const committedLedger = createInMemoryLedgerRepository([], laggingStores)()
    await seedClosingBalance(committedLedger, laggingStores, buildBalanceSeed())

    /** @type {import('#waste-balances/application/read-ledger.js').LedgerResource[]} */
    const reads = []
    /** @type {Array<string | null | undefined>} */
    const storedNumbers = []
    const ledgerRepository = {
      ...committedLedger,
      appendEvents: async (
        /** @type {Parameters<typeof committedLedger.appendEvents>[0]} */ events
      ) => {
        const appended = await committedLedger.appendEvents(events)
        storedNumbers.push((await prnRepository.findById(PRN_ID))?.prnNumber)
        await laggingStores.settled()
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

    // The read lands before the PRN store has the note's number.
    expect(storedNumbers).toEqual([undefined])
    expect(issuingEvent).toBeDefined()
    expect(issued.prnNumber).toEqual(expect.any(String))
    expect(issuingEvent?.prn?.prnNumber).toBe(issued.prnNumber)
  })

  it('states the note number on every event of the note to a read that holds no note', async () => {
    const prnRepository = createInMemoryPackagingRecyclingNotesRepository([
      buildIssuableSeed()
    ])(noopLogger())
    const noNotes = createInMemoryPackagingRecyclingNotesRepository([])(
      noopLogger()
    )

    const laggingStores = createLaggingStores()
    const committedLedger = createInMemoryLedgerRepository([], laggingStores)()
    await seedClosingBalance(committedLedger, laggingStores, buildBalanceSeed())
    await committedLedger.appendEvents([
      buildPrnCreatedEvent({
        ...LEDGER,
        number: 2,
        payload: { prnId: PRN_ID, amount: TONNAGE }
      })
    ])
    await laggingStores.settled()

    /** @type {import('#waste-balances/application/read-ledger.js').LedgerResource[]} */
    const reads = []
    const ledgerRepository = {
      ...committedLedger,
      appendEvents: async (
        /** @type {Parameters<typeof committedLedger.appendEvents>[0]} */ events
      ) => {
        const appended = await committedLedger.appendEvents(events)
        await laggingStores.settled()
        reads.push(await readLedger(committedLedger, noNotes, LEDGER))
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

    const [read] = reads
    expect(read.events.flatMap((event) => event.prn ?? [])).toEqual([
      { id: PRN_ID, prnNumber: issued.prnNumber, tonnage: TONNAGE },
      { id: PRN_ID, prnNumber: issued.prnNumber, tonnage: TONNAGE }
    ])
  })

  /**
   * Two notes issue at once against one ledger. Both take a number, and only
   * one of them reaches the ledger.
   */
  const issueTwoNotesAtOnce = async () => {
    const prns = prnRepositoryHolding(
      buildIssuableSeed(),
      buildSecondIssuableSeed()
    )

    const ledgerRepository = createInMemoryLedgerRepository(
      [],
      prns.laggingStores
    )()
    await seedClosingBalance(
      ledgerRepository,
      prns.laggingStores,
      buildBalanceSeed()
    )
    const organisationReadRepository = buildOrganisationReadRepository()

    const issue = (/** @type {string} */ id) =>
      updatePrnStatus({
        prnRepository: prns.prnRepository,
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
    const refusedId = results[0].status === 'rejected' ? PRN_ID : SECOND_PRN_ID

    return { ...prns, ledgerRepository, issue, results, refusedId }
  }

  /**
   * The issue events the ledger stored.
   *
   * @param {import('#waste-balances/repository/ledger-port.js').WasteBalanceLedgerRepository} ledgerRepository
   * @param {import('#common/helpers/lagging-store.js').LaggingStores} laggingStores
   */
  const issueEventsOn = async (ledgerRepository, laggingStores) => {
    await laggingStores.settled()
    return (await ledgerRepository.findAllInLedger(LEDGER)).value.filter(
      (event) => event.kind === LEDGER_EVENT_KIND.PRN_ISSUED
    )
  }

  it('lets only one of two notes issuing at once onto the ledger', async () => {
    const {
      laggingStores,
      prnRepository,
      ledgerRepository,
      issue,
      results,
      refusedId
    } = await issueTwoNotesAtOnce()

    const fulfilled = results.filter((r) => r.status === 'fulfilled')
    const rejected = results.filter((r) => r.status === 'rejected')
    expect(rejected).toHaveLength(1)
    expect(rejected[0].reason).toBeInstanceOf(LedgerSlotConflictError)
    expect(fulfilled).toHaveLength(1)
    expect(fulfilled[0].value.status.currentStatus).toBe(
      PRN_STATUS.AWAITING_ACCEPTANCE
    )

    expect(await issueEventsOn(ledgerRepository, laggingStores)).toHaveLength(1)

    // Both notes took a number before reaching the ledger.
    await laggingStores.settled()
    const notes = await Promise.all([
      prnRepository.findById(PRN_ID),
      prnRepository.findById(SECOND_PRN_ID)
    ])
    expect(notes.map((note) => note?.prnNumber)).toEqual([
      expect.any(String),
      expect.any(String)
    ])
    expect(notes[0]?.prnNumber).not.toBe(notes[1]?.prnNumber)

    // The refused note keeps its number for its next attempt, and its issue
    // event states that number.
    const kept = notes.find((note) => note?.id === refusedId)?.prnNumber
    await laggingStores.timePassesBetweenRequests()
    const reissued = await issue(refusedId)

    expect(reissued.status.currentStatus).toBe(PRN_STATUS.AWAITING_ACCEPTANCE)
    expect(reissued.prnNumber).toBe(kept)

    const afterRetry = await issueEventsOn(ledgerRepository, laggingStores)
    expect(afterRetry).toHaveLength(2)
    expect(afterRetry.at(-1)?.payload).toEqual(
      expect.objectContaining({ prnId: refusedId, prnNumber: kept })
    )
  })

  it('refuses a retry that reads the refused note before its number, and issues it under that number once it can be read', async () => {
    const { laggingStores, prnRepository, ledgerRepository, issue, refusedId } =
      await issueTwoNotesAtOnce()

    await expect(issue(refusedId)).rejects.toMatchObject({
      data: { kind: PRN_VERSION_CONFLICT }
    })
    expect(await issueEventsOn(ledgerRepository, laggingStores)).toHaveLength(1)

    await laggingStores.settled()
    const kept = (await prnRepository.findById(refusedId))?.prnNumber
    expect(kept).toEqual(expect.any(String))

    await laggingStores.timePassesBetweenRequests()
    const reissued = await issue(refusedId)

    expect(reissued.prnNumber).toBe(kept)
    expect(
      (await issueEventsOn(ledgerRepository, laggingStores)).at(-1)?.payload
    ).toEqual(expect.objectContaining({ prnId: refusedId, prnNumber: kept }))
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
      seed: () => ({ ...buildIssuableSeed(), prnNumber: HELD_NUMBER }),
      committedEvent: (
        /** @type {Parameters<typeof buildPrnIssuedEvent>[0]} */ overrides
      ) =>
        buildPrnIssuedEvent({
          ...overrides,
          payload: { prnId: PRN_ID, amount: TONNAGE, prnNumber: HELD_NUMBER }
        }),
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

      const laggingStores = createLaggingStores()
      const ledgerRepository = createInMemoryLedgerRepository(
        [],
        laggingStores
      )()
      const balance = buildBalanceSeed()
      await seedClosingBalance(ledgerRepository, laggingStores, balance)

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
      await laggingStores.settled()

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

      await laggingStores.settled()
      expect(
        (await ledgerRepository.findAllInLedger(LEDGER)).value
      ).toHaveLength(2)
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
      const laggingStores = createLaggingStores()
      const ledgerRepository = createInMemoryLedgerRepository(
        [],
        laggingStores
      )()
      await seedClosingBalance(ledgerRepository, laggingStores, opening)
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
      await laggingStores.settled()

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

      await laggingStores.settled()
      const latest = (await ledgerRepository.findLedgerHead(LEDGER)).value
        ?.latest
      expect(latest?.closingBalance).toEqual(closingBalance)
    }
  )
})
