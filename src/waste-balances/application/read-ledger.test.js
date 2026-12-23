import { describe, it, expect, beforeEach, vi } from 'vitest'

import { createLaggingStores } from '#common/helpers/lagging-store.js'
import { createInMemoryLedgerRepository } from '../repository/ledger-inmemory.js'
import {
  buildLedgerEvent,
  buildLedgerId,
  buildPrnAcceptedEvent,
  buildPrnCancelledAfterIssueEvent,
  buildPrnCreatedEvent,
  buildPrnIssuedEvent,
  buildWasteBalanceTransferredEvent,
  seedLedgerEvents
} from '../repository/ledger-test-helpers.js'
import { readLedger } from './read-ledger.js'

/**
 * @param {Array<{ id: string, prnNumber?: string | null }>} notes
 */
const noteReaderHolding = (notes) => ({
  findByIds: vi.fn(async () => notes)
})

describe('reading a waste balance ledger', () => {
  /** @type {import('../repository/ledger-port.js').WasteBalanceLedgerRepository} */
  let ledgerRepository
  /** @type {ReturnType<typeof noteReaderHolding>} */
  let noteReader
  /** @type {import('#common/helpers/lagging-store.js').LaggingStores} */
  let laggingStores

  beforeEach(() => {
    laggingStores = createLaggingStores()
    ledgerRepository = createInMemoryLedgerRepository([], laggingStores)()
    noteReader = noteReaderHolding([])
  })

  it('returns no events for a ledger that holds none', async () => {
    const result = await readLedger(
      ledgerRepository,
      noteReader,
      buildLedgerId()
    )

    expect(result.events).toEqual([])
  })

  it('gives each event one balance holding its opening and closing totals', async () => {
    await seedLedgerEvents(ledgerRepository, laggingStores, [
      buildLedgerEvent({
        openingBalance: { amount: 10, availableAmount: 8 },
        closingBalance: { amount: 30, availableAmount: 28 }
      })
    ])

    const result = await readLedger(
      ledgerRepository,
      noteReader,
      buildLedgerId()
    )

    expect(result.events).toEqual([
      expect.objectContaining({
        balance: {
          opening: { total: 10, available: 8 },
          closing: { total: 30, available: 28 }
        }
      })
    ])
  })

  it('names the summary log a submission event credits', async () => {
    await seedLedgerEvents(ledgerRepository, laggingStores, [
      buildLedgerEvent({ payload: { summaryLogId: 'log-7', creditTotal: 250 } })
    ])

    const result = await readLedger(
      ledgerRepository,
      noteReader,
      buildLedgerId()
    )

    expect(result.events).toEqual([
      expect.objectContaining({ summaryLog: { id: 'log-7', creditTotal: 250 } })
    ])
  })

  it('names the note a PRN event concerns, and its tonnage', async () => {
    await seedLedgerEvents(ledgerRepository, laggingStores, [
      buildPrnAcceptedEvent({ payload: { prnId: 'prn-9', amount: 40 } })
    ])
    noteReader = noteReaderHolding([{ id: 'prn-9', prnNumber: 'EX123456789' }])

    const result = await readLedger(
      ledgerRepository,
      noteReader,
      buildLedgerId()
    )

    expect(result.events).toEqual([
      expect.objectContaining({
        prn: { id: 'prn-9', prnNumber: 'EX123456789', tonnage: 40 }
      })
    ])
  })

  it('reads a transfer as a transfer between pools, naming no note or summary log', async () => {
    await seedLedgerEvents(ledgerRepository, laggingStores, [
      buildWasteBalanceTransferredEvent()
    ])

    const {
      events: [event]
    } = await readLedger(ledgerRepository, noteReader, buildLedgerId())

    expect(event.transfer).toEqual({
      kind: 'decemberPartTonne',
      tonnage: 0.25,
      from: 'december',
      to: 'nonDecember'
    })
    expect(event).not.toHaveProperty('prn')
    expect(event).not.toHaveProperty('summaryLog')
    expect(event.balance).toEqual({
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
    })
  })

  it('reads no note for a transfer', async () => {
    await seedLedgerEvents(ledgerRepository, laggingStores, [
      buildWasteBalanceTransferredEvent()
    ])

    await readLedger(ledgerRepository, noteReader, buildLedgerId())

    expect(noteReader.findByIds).not.toHaveBeenCalled()
  })

  it('gives a PRN event no number while the note it names holds none', async () => {
    await seedLedgerEvents(ledgerRepository, laggingStores, [
      buildPrnAcceptedEvent({ payload: { prnId: 'prn-9', amount: 40 } })
    ])
    noteReader = noteReaderHolding([{ id: 'prn-9' }])

    const result = await readLedger(
      ledgerRepository,
      noteReader,
      buildLedgerId()
    )

    expect(result.events).toEqual([
      expect.objectContaining({
        prn: { id: 'prn-9', prnNumber: null, tonnage: 40 }
      })
    ])
  })

  it('gives a PRN event no number when the note reader no longer holds the note', async () => {
    await seedLedgerEvents(ledgerRepository, laggingStores, [
      buildPrnAcceptedEvent({ payload: { prnId: 'prn-9', amount: 40 } })
    ])
    noteReader = noteReaderHolding([{ id: 'a-different-note' }])

    const result = await readLedger(
      ledgerRepository,
      noteReader,
      buildLedgerId()
    )

    expect(result.events).toEqual([
      expect.objectContaining({
        prn: { id: 'prn-9', prnNumber: null, tonnage: 40 }
      })
    ])
  })

  it('gives a PRN event no number while the ledger has not issued the note, though the note holds one', async () => {
    await seedLedgerEvents(ledgerRepository, laggingStores, [
      buildPrnCreatedEvent({ payload: { prnId: 'prn-9', amount: 40 } })
    ])
    noteReader = noteReaderHolding([{ id: 'prn-9', prnNumber: 'EX123456789' }])

    const result = await readLedger(
      ledgerRepository,
      noteReader,
      buildLedgerId()
    )

    expect(result.events).toEqual([
      expect.objectContaining({
        prn: { id: 'prn-9', prnNumber: null, tonnage: 40 }
      })
    ])
  })

  it('gives every event of an issued note the number its issue event carries, and reads no note', async () => {
    await seedLedgerEvents(ledgerRepository, laggingStores, [
      buildPrnCreatedEvent({
        number: 1,
        payload: { prnId: 'prn-9', amount: 40 }
      }),
      buildPrnIssuedEvent({
        number: 2,
        payload: { prnId: 'prn-9', amount: 40, prnNumber: 'EX123456789' }
      }),
      buildPrnCancelledAfterIssueEvent({
        number: 3,
        payload: { prnId: 'prn-9', amount: 40 }
      })
    ])

    const result = await readLedger(
      ledgerRepository,
      noteReader,
      buildLedgerId()
    )

    expect(result.events.map((event) => event.prn?.prnNumber)).toEqual([
      'EX123456789',
      'EX123456789',
      'EX123456789'
    ])
    expect(noteReader.findByIds).not.toHaveBeenCalled()
  })

  describe('with an issue event stored without a number', () => {
    const storedWithoutNumber = buildPrnIssuedEvent({
      number: 2,
      payload: { prnId: 'prn-9', amount: 40 }
    })

    beforeEach(() => {
      ledgerRepository = createInMemoryLedgerRepository(
        [
          buildPrnCreatedEvent({
            number: 1,
            payload: { prnId: 'prn-9', amount: 40 }
          }),
          storedWithoutNumber
        ],
        laggingStores
      )()
    })

    it('gives every event of the note the number the note holds', async () => {
      noteReader = noteReaderHolding([
        { id: 'prn-9', prnNumber: 'EX123456789' }
      ])

      const result = await readLedger(
        ledgerRepository,
        noteReader,
        buildLedgerId()
      )

      expect(result.events.map((event) => event.prn?.prnNumber)).toEqual([
        'EX123456789',
        'EX123456789'
      ])
    })

    it('gives the note no number when the note reader does not hold it', async () => {
      const result = await readLedger(
        ledgerRepository,
        noteReader,
        buildLedgerId()
      )

      expect(result.events.map((event) => event.prn?.prnNumber)).toEqual([
        null,
        null
      ])
    })

    it('reads only that note when another issue event carries its number', async () => {
      await seedLedgerEvents(ledgerRepository, laggingStores, [
        buildPrnIssuedEvent({
          number: 3,
          payload: { prnId: 'prn-10', amount: 5, prnNumber: 'EX987654321' }
        })
      ])
      noteReader = noteReaderHolding([
        { id: 'prn-9', prnNumber: 'EX123456789' }
      ])

      const result = await readLedger(
        ledgerRepository,
        noteReader,
        buildLedgerId()
      )

      expect(result.events.map((event) => event.prn?.prnNumber)).toEqual([
        'EX123456789',
        'EX123456789',
        'EX987654321'
      ])
      expect(noteReader.findByIds).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ ids: ['prn-9'] })
      )
    })
  })

  it('reads no note for a ledger that has issued none', async () => {
    await seedLedgerEvents(ledgerRepository, laggingStores, [
      buildPrnCreatedEvent({ payload: { prnId: 'prn-9', amount: 40 } })
    ])

    await readLedger(ledgerRepository, noteReader, buildLedgerId())

    expect(noteReader.findByIds).not.toHaveBeenCalled()
  })

  it('reads no note for a ledger whose events name none', async () => {
    await seedLedgerEvents(ledgerRepository, laggingStores, [
      buildLedgerEvent()
    ])

    await readLedger(ledgerRepository, noteReader, buildLedgerId())

    expect(noteReader.findByIds).not.toHaveBeenCalled()
  })

  it('reads no note for a registered-only ledger', async () => {
    const ledgerId = buildLedgerId({ accreditationNumber: null })
    await seedLedgerEvents(ledgerRepository, laggingStores, [
      buildLedgerEvent({ accreditationNumber: null })
    ])

    await readLedger(ledgerRepository, noteReader, ledgerId)

    expect(noteReader.findByIds).not.toHaveBeenCalled()
  })

  it('carries an actor the source knows only the id of', async () => {
    await seedLedgerEvents(ledgerRepository, laggingStores, [
      buildLedgerEvent({ createdBy: { id: 'user-9' } })
    ])

    const result = await readLedger(
      ledgerRepository,
      noteReader,
      buildLedgerId()
    )

    expect(result.events).toEqual([
      expect.objectContaining({ createdBy: { id: 'user-9' } })
    ])
  })

  it('carries an actor name and email where the source holds them', async () => {
    await seedLedgerEvents(ledgerRepository, laggingStores, [
      buildLedgerEvent({
        createdBy: { id: 'user-9', name: 'Jo Sample', email: 'jo@example.com' }
      })
    ])

    const result = await readLedger(
      ledgerRepository,
      noteReader,
      buildLedgerId()
    )

    expect(result.events).toEqual([
      expect.objectContaining({
        createdBy: {
          id: 'user-9',
          name: 'Jo Sample',
          email: 'jo@example.com'
        }
      })
    ])
  })

  it('addresses an event by its number and repeats no ledger id on it', async () => {
    await seedLedgerEvents(ledgerRepository, laggingStores, [
      buildLedgerEvent()
    ])

    const result = await readLedger(
      ledgerRepository,
      noteReader,
      buildLedgerId()
    )

    expect(result.events.map((event) => Object.keys(event).sort())).toEqual([
      ['balance', 'createdAt', 'createdBy', 'kind', 'number', 'summaryLog']
    ])
  })

  it('reads the events of the ledger it names in order', async () => {
    await seedLedgerEvents(ledgerRepository, laggingStores, [
      buildLedgerEvent({ number: 1 })
    ])
    await seedLedgerEvents(ledgerRepository, laggingStores, [
      buildLedgerEvent({ number: 2 })
    ])
    await seedLedgerEvents(ledgerRepository, laggingStores, [
      buildLedgerEvent({ accreditationNumber: null, number: 1 })
    ])

    const result = await readLedger(
      ledgerRepository,
      noteReader,
      buildLedgerId()
    )

    expect(result.events.map((event) => event.number)).toEqual([1, 2])
  })
})
