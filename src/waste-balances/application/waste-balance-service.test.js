import { describe, it, expect, beforeEach } from 'vitest'

import { createLaggingStores } from '#common/helpers/lagging-store.js'
import { createInMemoryLedgerRepository } from '../repository/ledger-inmemory.js'
import { LEDGER_EVENT_KIND } from '../repository/ledger-schema.js'
import { LedgerSlotConflictError } from '../repository/ledger-port.js'
import {
  buildPrnCreatedEvent,
  buildPrnIssuedEvent
} from '../repository/ledger-test-helpers.js'
import {
  createPrn as decideCreatePrn,
  issuePrn as decideIssuePrn,
  cancelPrnCreation as decideCancelPrnCreation,
  cancelIssuedPrn as decideCancelIssuedPrn,
  acceptPrn as decideAcceptPrn,
  rejectPrn as decideRejectPrn,
  PRN_COMMAND_STATUS,
  PRN_COMMAND_REJECTION
} from '../domain/commands.js'
import { toSummaryLogFileId } from '#summary-logs/domain/ids.js'
import { DEFAULT_LEDGER_ID } from '#waste-records/test-support.js'
import { toAccreditationNumber } from '#domain/organisations/numbers.js'
import { createWasteBalanceService } from './waste-balance-service.js'

const ledgerId = DEFAULT_LEDGER_ID

const createdBy = {
  id: 'user-1',
  name: 'Test User',
  email: 'user@example.test'
}

/**
 * @import { LedgerBalanceSnapshot, PrnPayload, PrnAcceptedPayload } from '#waste-balances/repository/ledger-schema.js'
 * @import { PrnDecision } from '#waste-balances/domain/commands.js'
 */

/**
 * The events a decider committed. Every caller below has already put enough
 * balance on the ledger, so a rejection here is the test's own mistake.
 *
 * @param {PrnDecision} decision
 */
const committedEvents = (decision) => {
  if (decision.status === PRN_COMMAND_STATUS.REJECTED) {
    throw new Error(`expected a committed decision, got ${decision.reason}`)
  }
  return decision.events
}

describe('createWasteBalanceService', () => {
  let ledgerRepository
  let service
  /** @type {import('#common/helpers/lagging-store.js').LaggingStores} */
  let laggingStores

  beforeEach(() => {
    laggingStores = createLaggingStores()
    ledgerRepository = createInMemoryLedgerRepository([], laggingStores)()
    service = createWasteBalanceService(ledgerRepository)
  })

  describe('commitSummaryLogSubmittedEvent', () => {
    it('opens the ledger from zero on the first submission', async () => {
      const [event] = await service.commitSummaryLogSubmittedEvent(
        ledgerId,
        { summaryLogId: 'log-A', creditTotal: 150 },
        createdBy
      )

      expect(event.number).toBe(1)
      expect(event).not.toHaveProperty('organisationId')
      expect(event).not.toHaveProperty('registrationId')
      expect(event).not.toHaveProperty('accreditationId')
      expect(event.organisationNumber).toBe(ledgerId.organisationNumber)
      expect(event.registrationNumber).toBe('REG-1')
      expect(event.accreditationNumber).toBe('ACC-1')
      expect(event.kind).toBe(LEDGER_EVENT_KIND.SUMMARY_LOG_SUBMITTED)
      expect(event.payload).toEqual({ summaryLogId: 'log-A', creditTotal: 150 })
      expect(event.openingBalance).toEqual({ amount: 0, availableAmount: 0 })
      expect(event.closingBalance).toEqual({
        amount: 150,
        availableAmount: 150
      })
      expect(event.createdBy).toEqual(createdBy)
      expect(event.createdAt).toBeInstanceOf(Date)
    })

    it('appends at the next head, moving the balance by the credit-total delta', async () => {
      await service.commitSummaryLogSubmittedEvent(
        ledgerId,
        { summaryLogId: 'log-A', creditTotal: 150 },
        createdBy
      )
      await laggingStores.timePassesBetweenRequests()

      const [event] = await service.commitSummaryLogSubmittedEvent(
        ledgerId,
        { summaryLogId: 'log-B', creditTotal: 200 },
        createdBy
      )

      expect(event.number).toBe(2)
      expect(event.openingBalance).toEqual({
        amount: 150,
        availableAmount: 150
      })
      expect(event.closingBalance).toEqual({
        amount: 200,
        availableAmount: 200
      })
    })

    it('lets one of two concurrent submissions win and surfaces the loser as a slot conflict', async () => {
      const results = await Promise.allSettled([
        service.commitSummaryLogSubmittedEvent(
          ledgerId,
          { summaryLogId: 'log-A', creditTotal: 150 },
          createdBy
        ),
        service.commitSummaryLogSubmittedEvent(
          ledgerId,
          { summaryLogId: 'log-B', creditTotal: 200 },
          createdBy
        )
      ])

      const fulfilled = results.filter((r) => r.status === 'fulfilled')
      const rejected = results.filter((r) => r.status === 'rejected')
      expect(fulfilled).toHaveLength(1)
      expect(rejected).toHaveLength(1)
      expect(rejected[0].reason).toBeInstanceOf(LedgerSlotConflictError)

      await laggingStores.settled()
      const { value: all } = await ledgerRepository.findAllInLedger(ledgerId)
      expect(all).toHaveLength(1)
    })
  })

  describe('a submission after the first', () => {
    const firstLog = {
      summaryLogId: toSummaryLogFileId('log-A'),
      creditTotal: 150,
      decemberCreditTotal: 50
    }
    const secondLog = {
      summaryLogId: toSummaryLogFileId('log-B'),
      creditTotal: 200,
      decemberCreditTotal: 80
    }

    /** @param {typeof firstLog} submission */
    const submit = (submission) =>
      service.commitSummaryLogSubmittedEvent(ledgerId, submission, createdBy)

    const closingBalance = async () => {
      await laggingStores.settled()
      return (await ledgerRepository.findLedgerHead(ledgerId)).value?.latest
        .closingBalance
    }

    beforeEach(async () => {
      await submit(firstLog)
    })

    it('credits only what a second submission adds, once it reads the first', async () => {
      await laggingStores.timePassesBetweenRequests()
      await submit(secondLog)

      expect(await closingBalance()).toEqual({
        amount: 200,
        availableAmount: 200,
        decemberAmount: 80,
        decemberAvailableAmount: 80
      })
    })

    it('credits a redelivered submission once, once it reads the first delivery', async () => {
      await laggingStores.timePassesBetweenRequests()
      await submit(firstLog)

      expect(await closingBalance()).toEqual({
        amount: 150,
        availableAmount: 150,
        decemberAmount: 50,
        decemberAvailableAmount: 50
      })
    })

    it('refuses a redelivered submission that reads none of the ledger, and credits it once when it is delivered again', async () => {
      await expect(submit(firstLog)).rejects.toBeInstanceOf(
        LedgerSlotConflictError
      )

      await laggingStores.timePassesBetweenRequests()
      await submit(firstLog)

      expect(await closingBalance()).toEqual({
        amount: 150,
        availableAmount: 150,
        decemberAmount: 50,
        decemberAvailableAmount: 50
      })
    })
  })

  describe('a balance read for update', () => {
    const seedLedger = async (creditTotal = 1000) => {
      await service.commitSummaryLogSubmittedEvent(
        ledgerId,
        { summaryLogId: 'seed', creditTotal },
        createdBy
      )
      await laggingStores.settled()
    }

    /**
     * Fold the ledger and run one of the pure deciders against the balance,
     * without committing. A real caller rules on more than the balance before
     * deciding; these cases are about what the ledger hands it and what it does
     * with the decision that comes back.
     *
     * Every case below seeds the ledger first, so the fold resolves a balance
     * and the deciders — which take a snapshot, not a nullable one — can be
     * handed it directly.
     *
     * @param {(balance: LedgerBalanceSnapshot, payload: PrnPayload & PrnAcceptedPayload) => PrnDecision} decide
     * @param {PrnPayload & PrnAcceptedPayload} payload
     */
    const decideCommand = async (decide, payload) => {
      const { balance } = await service.readBalanceForUpdate(
        ledgerId,
        createdBy
      )
      return decide(/** @type {LedgerBalanceSnapshot} */ (balance), payload)
    }

    /**
     * A caller in miniature: read the balance for update, decide against what
     * it folded, and commit the decision that comes back. An issue's payload
     * carries the note's number, as a real caller states it.
     *
     * @param {(balance: LedgerBalanceSnapshot, payload: PrnPayload & PrnAcceptedPayload) => PrnDecision} decide
     * @param {PrnPayload & PrnAcceptedPayload & { prnNumber?: string }} payload
     */
    const runCommand = async (decide, payload) => {
      const { balance, append } = await service.readBalanceForUpdate(
        ledgerId,
        createdBy
      )
      const decision = decide(
        /** @type {LedgerBalanceSnapshot} */ (balance),
        payload
      )
      return {
        status: decision.status,
        events: await append(committedEvents(decision))
      }
    }

    it('createPrn commits a prn-created event ringfencing the available balance', async () => {
      await seedLedger()

      const result = await runCommand(decideCreatePrn, {
        prnId: 'prn-1',
        amount: 100
      })

      expect(result.status).toBe(PRN_COMMAND_STATUS.COMMITTED)
      const [event] = result.events
      expect(event.number).toBe(2)
      expect(event).toMatchObject({
        organisationNumber: ledgerId.organisationNumber,
        registrationNumber: ledgerId.registrationNumber,
        accreditationNumber: ledgerId.accreditationNumber
      })
      expect(event.kind).toBe(LEDGER_EVENT_KIND.PRN_CREATED)
      expect(event.payload).toEqual({ prnId: 'prn-1', amount: 100 })
      expect(event.closingBalance).toEqual({
        amount: 1000,
        availableAmount: 900
      })
    })

    it('createPrn rejects insufficient available balance without appending', async () => {
      await seedLedger(50)

      const decision = await decideCommand(decideCreatePrn, {
        prnId: 'prn-1',
        amount: 100
      })

      expect(decision).toMatchObject({
        status: PRN_COMMAND_STATUS.REJECTED,
        reason: PRN_COMMAND_REJECTION.INSUFFICIENT_AVAILABLE_BALANCE
      })
      const { value: all } = await ledgerRepository.findAllInLedger(ledgerId)
      expect(all).toHaveLength(1)
    })

    it('hands back the head its fold reached', async () => {
      await service.commitSummaryLogSubmittedEvent(
        ledgerId,
        { summaryLogId: 'log-A', creditTotal: 150 },
        createdBy
      )
      await laggingStores.timePassesBetweenRequests()
      await service.commitSummaryLogSubmittedEvent(
        ledgerId,
        { summaryLogId: 'log-B', creditTotal: 200 },
        createdBy
      )
      await laggingStores.timePassesBetweenRequests()

      const { head } = await service.readBalanceForUpdate(ledgerId, createdBy)

      expect(head).toBe(2)
    })

    it('folds at the version asked for when its read lags behind', async () => {
      await service.commitSummaryLogSubmittedEvent(
        ledgerId,
        { summaryLogId: 'log-A', creditTotal: 150 },
        createdBy
      )

      const { head, balance } = await service.readBalanceForUpdate(
        ledgerId,
        createdBy,
        { minimumVersion: 1 }
      )

      expect({ head, amount: balance?.amount }).toEqual({
        head: 1,
        amount: 150
      })
    })

    it('hands back head 0 when the ledger has no events', async () => {
      const { head } = await service.readBalanceForUpdate(ledgerId, createdBy)

      expect(head).toBe(0)
    })

    it('hands back a null balance when the ledger has no events', async () => {
      // What a missing ledger means depends on the transition being made, so
      // the ledger reports it rather than ruling on it.
      const { balance } = await service.readBalanceForUpdate(
        ledgerId,
        createdBy
      )

      expect(balance).toBeNull()
      expect(
        (await ledgerRepository.findAllInLedger(ledgerId)).value
      ).toHaveLength(0)
    })

    it('issuePrn commits a prn-issued event deducting the total balance', async () => {
      await seedLedger()

      const result = await runCommand(decideIssuePrn, {
        prnId: 'prn-1',
        amount: 75,
        prnNumber: 'ER2600001'
      })

      expect(result.status).toBe(PRN_COMMAND_STATUS.COMMITTED)
      expect(result.events[0].closingBalance).toEqual({
        amount: 925,
        availableAmount: 1000
      })
    })

    it('issuePrn rejects insufficient total balance', async () => {
      await seedLedger(50)

      const decision = await decideCommand(decideIssuePrn, {
        prnId: 'prn-1',
        amount: 100
      })

      expect(decision).toMatchObject({
        status: PRN_COMMAND_STATUS.REJECTED,
        reason: PRN_COMMAND_REJECTION.INSUFFICIENT_TOTAL_BALANCE
      })
    })

    it('cancelPrnCreation commits a credit of the available balance', async () => {
      await seedLedger()
      await runCommand(decideCreatePrn, { prnId: 'prn-1', amount: 100 })
      await laggingStores.timePassesBetweenRequests()

      const result = await runCommand(decideCancelPrnCreation, {
        prnId: 'prn-1',
        amount: 100
      })

      expect(result.events[0].kind).toBe(
        LEDGER_EVENT_KIND.PRN_CREATION_CANCELLED
      )
      expect(result.events[0].closingBalance).toEqual({
        amount: 1000,
        availableAmount: 1000
      })
    })

    it('cancelIssuedPrn commits a credit of both balances', async () => {
      await seedLedger()
      await runCommand(decideIssuePrn, {
        prnId: 'prn-1',
        amount: 100,
        prnNumber: 'ER2600001'
      })
      await laggingStores.timePassesBetweenRequests()

      const result = await runCommand(decideCancelIssuedPrn, {
        prnId: 'prn-1',
        amount: 100
      })

      expect(result.events[0].kind).toBe(
        LEDGER_EVENT_KIND.PRN_CANCELLED_AFTER_ISSUE
      )
      expect(result.events[0].closingBalance).toEqual({
        amount: 1000,
        availableAmount: 1100
      })
    })

    it('acceptPrn commits a status-only event leaving the balance unchanged', async () => {
      await seedLedger()

      const result = await runCommand(decideAcceptPrn, {
        prnId: 'prn-1',
        amount: 100
      })

      expect(result.events[0].kind).toBe(LEDGER_EVENT_KIND.PRN_ACCEPTED)
      expect(result.events[0].closingBalance).toEqual({
        amount: 1000,
        availableAmount: 1000
      })
    })

    it('rejectPrn commits a status-only event leaving the balance unchanged', async () => {
      await seedLedger()

      const result = await runCommand(decideRejectPrn, {
        prnId: 'prn-1',
        amount: 100
      })

      expect(result.events[0].kind).toBe(LEDGER_EVENT_KIND.PRN_REJECTED)
      expect(result.events[0].closingBalance).toEqual({
        amount: 1000,
        availableAmount: 1000
      })
    })

    it('decides against the head it appends at, not the one the caller read', async () => {
      await seedLedger()

      // What the caller saw before it asked to read for update.
      const readByCaller = await service.currentBalance(ledgerId)
      expect(readByCaller?.availableAmount).toBe(1000)

      // A competing writer lands after that read and before the command runs.
      await runCommand(decideCreatePrn, { prnId: 'prn-2', amount: 10 })
      await laggingStores.timePassesBetweenRequests()

      const payload = { prnId: 'prn-1', amount: 10 }
      const { balance, append } = await service.readBalanceForUpdate(
        ledgerId,
        createdBy
      )
      await append(committedEvents(decideCreatePrn(balance, payload)))

      expect(balance.availableAmount).toBe(990)
      await laggingStores.settled()
      expect(await service.currentBalance(ledgerId)).toMatchObject({
        availableAmount: 980
      })
    })

    it('appends nothing when the caller never commits', async () => {
      await seedLedger()

      await service.readBalanceForUpdate(ledgerId, createdBy)

      const { value: all } = await ledgerRepository.findAllInLedger(ledgerId)
      expect(all).toHaveLength(1)
    })

    // Committing twice off one read is a caller error, and the guard's value is
    // saying so: the captured head means the slot index would refuse it anyway,
    // but as the same conflict a genuine competing writer produces, which the
    // routes map to a 409 telling a client to retry something retrying cannot
    // fix.
    it('refuses a second commit off one read as a caller error, not a slot conflict', async () => {
      await seedLedger()

      const payload = { prnId: 'prn-1', amount: 10 }
      const { balance, append } = await service.readBalanceForUpdate(
        ledgerId,
        createdBy
      )
      const events = committedEvents(decideCreatePrn(balance, payload))
      await append(events)

      await expect(append(events)).rejects.toMatchObject({
        isBoom: true,
        output: { statusCode: 500 }
      })
      await laggingStores.settled()
      expect(
        (await ledgerRepository.findAllInLedger(ledgerId)).value
      ).toHaveLength(2)
    })

    it('commits at the head it folded at, so a competitor that lands first wins the slot', async () => {
      await seedLedger()

      const payload = { prnId: 'prn-1', amount: 10 }
      const { balance, append } = await service.readBalanceForUpdate(
        ledgerId,
        createdBy
      )

      // A competing writer takes the slot between the fold and the commit.
      await runCommand(decideCreatePrn, { prnId: 'prn-2', amount: 10 })

      await expect(
        append(committedEvents(decideCreatePrn(balance, payload)))
      ).rejects.toBeInstanceOf(LedgerSlotConflictError)
    })

    it('carries the December portion through the whole PRN lifecycle', async () => {
      // Open a ledger that holds a December portion.
      await service.commitSummaryLogSubmittedEvent(
        ledgerId,
        { summaryLogId: 'seed', creditTotal: 1000, decemberCreditTotal: 250 },
        createdBy
      )
      await laggingStores.settled()
      expect(await service.currentBalance(ledgerId)).toMatchObject({
        amount: 1000,
        decemberAmount: 250,
        decemberAvailableAmount: 250
      })

      // The fold hands each command a balance that still carries December, and
      // every PRN event leaves those amounts as they opened.
      const created = await runCommand(decideCreatePrn, {
        prnId: 'prn-1',
        amount: 100
      })
      expect(created.events[0].closingBalance).toMatchObject({
        availableAmount: 900,
        decemberAmount: 250,
        decemberAvailableAmount: 250
      })
      await laggingStores.timePassesBetweenRequests()

      const issued = await runCommand(decideIssuePrn, {
        prnId: 'prn-2',
        amount: 300,
        prnNumber: 'ER2600002'
      })
      expect(issued.events[0].closingBalance).toMatchObject({
        amount: 700,
        decemberAmount: 250,
        decemberAvailableAmount: 250
      })
      await laggingStores.timePassesBetweenRequests()

      const cancelled = await runCommand(decideCancelPrnCreation, {
        prnId: 'prn-1',
        amount: 100
      })
      expect(cancelled.events[0].closingBalance).toMatchObject({
        decemberAmount: 250,
        decemberAvailableAmount: 250
      })

      // After all the PRN activity the resolved balance still surfaces December.
      await laggingStores.settled()
      expect(await service.currentBalance(ledgerId)).toMatchObject({
        decemberAmount: 250,
        decemberAvailableAmount: 250
      })
    })
  })

  describe('prnCatchupEvents', () => {
    const catchupParams = {
      organisationNumber: ledgerId.organisationNumber,
      registrationNumber: ledgerId.registrationNumber,
      accreditationNumber: toAccreditationNumber('ACC-1'),
      year: ledgerId.year,
      prnId: 'prn-1'
    }

    it('returns the PRN catch-up events after the watermark in order', async () => {
      await ledgerRepository.appendEvents([
        buildPrnCreatedEvent({
          number: 1,
          payload: { prnId: 'prn-1', amount: 10 }
        })
      ])
      await ledgerRepository.appendEvents([
        buildPrnIssuedEvent({
          number: 2,
          payload: { prnId: 'prn-1', amount: 10, prnNumber: 'ER2600001' }
        })
      ])
      await laggingStores.settled()

      const events = await service.prnCatchupEvents({
        ...catchupParams,
        afterEventNumber: 1
      })

      expect(events).toHaveLength(1)
      expect(events[0].number).toBe(2)
      expect(events[0].kind).toBe(LEDGER_EVENT_KIND.PRN_ISSUED)
    })

    it('waits for the ledger to reach a minimum version', async () => {
      await ledgerRepository.appendEvents([
        buildPrnCreatedEvent({
          number: 1,
          payload: { prnId: 'prn-1', amount: 10 }
        })
      ])

      const events = await service.prnCatchupEvents({
        ...catchupParams,
        afterEventNumber: 0,
        minimumVersion: 1
      })

      expect(events.map(({ number }) => number)).toEqual([1])
    })
  })

  describe('prnIdsInLedgerAfter', () => {
    it('gives the PRNs named past the number, at the version read', async () => {
      await ledgerRepository.appendEvents([
        buildPrnCreatedEvent({ number: 1 }),
        buildPrnCreatedEvent({
          number: 2,
          payload: { prnId: 'prn-2', amount: 10 }
        })
      ])
      await laggingStores.settled()

      expect(await service.prnIdsInLedgerAfter(ledgerId, 1)).toEqual({
        version: 2,
        value: ['prn-2']
      })
    })
  })

  describe('currentBalance', () => {
    it('resolves to null for a ledger with no events', async () => {
      expect(await service.currentBalance(ledgerId)).toBeNull()
    })

    it('folds the ledger into its current balance', async () => {
      await service.commitSummaryLogSubmittedEvent(
        ledgerId,
        { summaryLogId: 'log-A', creditTotal: 150 },
        createdBy
      )
      await laggingStores.timePassesBetweenRequests()
      const payload = { prnId: 'prn-1', amount: 40 }
      const { balance: folded, append } = await service.readBalanceForUpdate(
        ledgerId,
        createdBy
      )
      await append(committedEvents(decideCreatePrn(folded, payload)))
      await laggingStores.settled()

      const balance = await service.currentBalance(ledgerId)

      expect(balance).toMatchObject({
        registrationNumber: ledgerId.registrationNumber,
        accreditationNumber: ledgerId.accreditationNumber,
        amount: 150,
        availableAmount: 110
      })
    })
  })
})
