import { describe, it, expect, beforeEach } from 'vitest'

import { createLaggingStores } from '#common/helpers/lagging-store.js'
import { toRegistrationNumber } from '#domain/organisations/numbers.js'
import { DEFAULT_LEDGER_ID } from '#waste-records/test-support.js'

import { createInMemoryLedgerRepository } from '../repository/ledger-inmemory.js'
import { LedgerSlotConflictError } from '../repository/ledger-port.js'
import {
  LEDGER_EVENT_KIND,
  POOL,
  WASTE_BALANCE_TRANSFER_KIND
} from '../repository/ledger-schema.js'
import { WASTE_BALANCE_TRANSFER_REJECTION } from '../domain/commands.js'
import {
  WASTE_BALANCE_TRANSFER_OUTCOME,
  commitWasteBalanceTransfer
} from './commit-waste-balance-transfer.js'
import { createWasteBalanceService } from './waste-balance-service.js'

const ledgerId = DEFAULT_LEDGER_ID

const user = { id: 'user-1', name: 'Operator', email: 'operator@example.test' }

const decemberPartTonne = {
  kind: WASTE_BALANCE_TRANSFER_KIND.DECEMBER_PART_TONNE,
  tonnage: 0.25
}

describe('commitWasteBalanceTransfer', () => {
  /** @type {import('#common/helpers/lagging-store.js').LaggingStores} */
  let laggingStores
  let ledgerRepository
  let wasteBalanceService

  /** @param {{ creditTotal: number, decemberCreditTotal: number }} totals */
  const submit = async (totals) => {
    await wasteBalanceService.commitSummaryLogSubmittedEvent(
      ledgerId,
      { summaryLogId: `log-${totals.creditTotal}`, ...totals },
      user
    )
    await laggingStores.timePassesBetweenRequests()
  }

  beforeEach(async () => {
    laggingStores = createLaggingStores()
    ledgerRepository = createInMemoryLedgerRepository([], laggingStores)()
    wasteBalanceService = createWasteBalanceService(ledgerRepository)
    await submit({ creditTotal: 500.35, decemberCreditTotal: 120.25 })
  })

  it('appends the transfer at the head it was based on, by the user', async () => {
    const outcome = await commitWasteBalanceTransfer({
      wasteBalanceService,
      ledgerId,
      basedOn: 1,
      request: decemberPartTonne,
      user
    })

    expect(outcome).toMatchObject({
      status: WASTE_BALANCE_TRANSFER_OUTCOME.COMMITTED,
      transfer: {
        transferKind: WASTE_BALANCE_TRANSFER_KIND.DECEMBER_PART_TONNE,
        amount: 0.25,
        fromPool: POOL.DECEMBER,
        toPool: POOL.GENERAL
      },
      event: {
        number: 2,
        kind: LEDGER_EVENT_KIND.WASTE_BALANCE_TRANSFERRED,
        payload: {
          transferKind: WASTE_BALANCE_TRANSFER_KIND.DECEMBER_PART_TONNE,
          amount: 0.25,
          fromPool: POOL.DECEMBER,
          toPool: POOL.GENERAL
        },
        closingBalance: {
          amount: 500.35,
          availableAmount: 500.35,
          decemberAmount: 120,
          decemberAvailableAmount: 120
        },
        createdBy: user
      }
    })
  })

  it('refuses a transfer based on an earlier head, appending nothing', async () => {
    await submit({ creditTotal: 502.35, decemberCreditTotal: 120.25 })

    const outcome = await commitWasteBalanceTransfer({
      wasteBalanceService,
      ledgerId,
      basedOn: 1,
      request: decemberPartTonne,
      user
    })

    expect(outcome).toEqual({
      status: WASTE_BALANCE_TRANSFER_OUTCOME.STALE,
      head: 2
    })
    await laggingStores.settled()
    expect(
      (await ledgerRepository.findAllInLedger(ledgerId)).value
    ).toHaveLength(2)
  })

  it('waits for the version it was based on when its read lags behind', async () => {
    await wasteBalanceService.commitSummaryLogSubmittedEvent(
      ledgerId,
      {
        summaryLogId: 'log-lagging',
        creditTotal: 502.35,
        decemberCreditTotal: 120.25
      },
      user
    )

    const outcome = await commitWasteBalanceTransfer({
      wasteBalanceService,
      ledgerId,
      basedOn: 2,
      request: decemberPartTonne,
      user
    })

    expect(outcome).toMatchObject({
      status: WASTE_BALANCE_TRANSFER_OUTCOME.COMMITTED,
      event: { number: 3 }
    })
  })

  it('appends nothing when the transfer is rejected', async () => {
    const outcome = await commitWasteBalanceTransfer({
      wasteBalanceService,
      ledgerId,
      basedOn: 1,
      request: { ...decemberPartTonne, tonnage: 0.3 },
      user
    })

    expect(outcome).toEqual({
      status: WASTE_BALANCE_TRANSFER_OUTCOME.REJECTED,
      reason: WASTE_BALANCE_TRANSFER_REJECTION.PART_TONNE_MISMATCH,
      amount: 0.25
    })
    await laggingStores.settled()
    expect(
      (await ledgerRepository.findAllInLedger(ledgerId)).value
    ).toHaveLength(1)
  })

  it('rejects a transfer from a ledger with no events', async () => {
    const emptyLedgerId = {
      ...ledgerId,
      registrationNumber: toRegistrationNumber('R26ER5001180099PL')
    }

    const outcome = await commitWasteBalanceTransfer({
      wasteBalanceService,
      ledgerId: emptyLedgerId,
      basedOn: 0,
      request: decemberPartTonne,
      user
    })

    expect(outcome).toMatchObject({
      status: WASTE_BALANCE_TRANSFER_OUTCOME.REJECTED,
      reason: WASTE_BALANCE_TRANSFER_REJECTION.NOTHING_TO_TRANSFER
    })
  })

  it('surfaces a slot conflict when another write lands after its read', async () => {
    const racingService = {
      ...wasteBalanceService,
      /** @type {typeof wasteBalanceService.readBalanceForUpdate} */
      readBalanceForUpdate: async (...args) => {
        const read = await wasteBalanceService.readBalanceForUpdate(...args)
        await submit({ creditTotal: 502.35, decemberCreditTotal: 120.25 })
        return read
      }
    }

    await expect(
      commitWasteBalanceTransfer({
        wasteBalanceService: racingService,
        ledgerId,
        basedOn: 1,
        request: decemberPartTonne,
        user
      })
    ).rejects.toThrow(LedgerSlotConflictError)
  })
})
