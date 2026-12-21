import { describe, it, expect, vi, beforeEach } from 'vitest'

import { reconcileStalePrnProjections } from './reconcile-stale-prn-projections.js'
import { runReconcileStalePrnProjections } from './run-reconcile-stale-prn-projections.js'
import { seedLedgerCheckpoints } from './seed-ledger-checkpoints.js'

vi.mock('./reconcile-stale-prn-projections.js', () => ({
  reconcileStalePrnProjections: vi.fn()
}))
vi.mock('./seed-ledger-checkpoints.js', () => ({
  seedLedgerCheckpoints: vi.fn()
}))

const cleanResult = {
  ledgers: 2,
  moved: 1,
  checked: 3,
  drifting: 0,
  repaired: 0,
  folded: 0,
  stamped: 0,
  stillDrifting: 0,
  failed: 0,
  reports: [],
  failures: []
}

describe('runReconcileStalePrnProjections', () => {
  /** @type {*} */
  let mockServer
  /** @type {*} */
  let mockLock

  beforeEach(() => {
    vi.clearAllMocks()

    mockLock = { free: vi.fn().mockResolvedValue(undefined) }
    mockServer = {
      app: {
        packagingRecyclingNotesRepository: {},
        prnLedgerCheckpointsRepository: {},
        wasteBalanceService: {}
      },
      db: {},
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
      locker: { lock: vi.fn().mockResolvedValue(mockLock) }
    }

    vi.mocked(reconcileStalePrnProjections).mockResolvedValue(cleanResult)
    vi.mocked(seedLedgerCheckpoints).mockResolvedValue(null)
  })

  it('sweeps under the lock and reports the summary', async () => {
    await runReconcileStalePrnProjections(mockServer)

    expect(reconcileStalePrnProjections).toHaveBeenCalledWith(
      expect.objectContaining({
        prnRepository: mockServer.app.packagingRecyclingNotesRepository,
        checkpointsRepository: mockServer.app.prnLedgerCheckpointsRepository,
        service: mockServer.app.wasteBalanceService
      })
    )
    expect(mockServer.locker.lock).toHaveBeenCalledWith(
      'reconcile-stale-prn-projections'
    )
    expect(mockLock.free).toHaveBeenCalled()
    expect(mockServer.logger.info).toHaveBeenCalledWith({
      message:
        'Reconcile stale PRN projections: ledgers=2 moved=1 checked=3 drifting=0 repaired=0 folded=0 stamped=0 stillDrifting=0 failed=0'
    })
    expect(mockServer.logger.info).not.toHaveBeenCalledWith({
      message: expect.stringContaining('Seeded')
    })
  })

  it('seeds the ledgers before the sweep and logs how many it listed', async () => {
    vi.mocked(seedLedgerCheckpoints).mockResolvedValue(4)

    await runReconcileStalePrnProjections(mockServer)

    expect(seedLedgerCheckpoints).toHaveBeenCalledWith(
      expect.objectContaining({
        prnRepository: mockServer.app.packagingRecyclingNotesRepository,
        checkpointsRepository: mockServer.app.prnLedgerCheckpointsRepository
      })
    )
    expect(
      vi.mocked(seedLedgerCheckpoints).mock.invocationCallOrder[0]
    ).toBeLessThan(
      vi.mocked(reconcileStalePrnProjections).mock.invocationCallOrder[0]
    )
    expect(mockServer.logger.info).toHaveBeenCalledWith({
      message: 'Seeded stale PRN sweep ledgers: ledgers=4'
    })
  })

  it('logs each drift finding and failure', async () => {
    vi.mocked(reconcileStalePrnProjections).mockResolvedValue({
      ledgers: 2,
      moved: 1,
      checked: 2,
      drifting: 1,
      repaired: 1,
      folded: 1,
      stamped: 0,
      stillDrifting: 0,
      failed: 1,
      reports: [
        {
          prnId: 'prn-1',
          prnNumber: 'TT2600001',
          currentStatus: 'awaiting_acceptance',
          lastAppliedEventNumber: 2,
          unappliedCount: 1,
          minUnappliedNumber: 3,
          wouldBecomeStatus: 'awaiting_cancellation'
        }
      ],
      failures: [{ prnId: 'prn-2', error: 'Error: connection reset' }]
    })

    await runReconcileStalePrnProjections(mockServer)

    expect(mockServer.logger.info).toHaveBeenCalledWith({
      message:
        'Stale PRN projection: prnId=prn-1 prnNumber=TT2600001 currentStatus=awaiting_acceptance lastAppliedEventNumber=2 unapplied=1 minUnappliedNumber=3 wouldBecomeStatus=awaiting_cancellation'
    })
    expect(mockServer.logger.error).toHaveBeenCalledWith({
      message: 'Reconcile failed for PRN prn-2: Error: connection reset'
    })
    expect(mockServer.logger.info).toHaveBeenCalledWith({
      message:
        'Reconcile stale PRN projections: ledgers=2 moved=1 checked=2 drifting=1 repaired=1 folded=1 stamped=0 stillDrifting=0 failed=1'
    })
  })

  it('skips the run when the lock is held by another instance', async () => {
    mockServer.locker.lock.mockResolvedValue(null)

    await runReconcileStalePrnProjections(mockServer)

    expect(reconcileStalePrnProjections).not.toHaveBeenCalled()
    expect(mockServer.logger.info).toHaveBeenCalledWith({
      message: 'Unable to obtain lock, skipping reconcile stale PRN projections'
    })
  })

  it('releases the lock and logs an error when the scan throws', async () => {
    const error = new Error('mongo unavailable')
    vi.mocked(reconcileStalePrnProjections).mockRejectedValue(error)

    await runReconcileStalePrnProjections(mockServer)

    expect(mockServer.logger.error).toHaveBeenCalledWith({
      err: error,
      message: 'Failed to run reconcile stale PRN projections'
    })
    expect(mockLock.free).toHaveBeenCalled()
  })

  it('tolerates the locker itself throwing', async () => {
    const error = new Error('locker unavailable')
    mockServer.locker.lock.mockRejectedValue(error)

    await runReconcileStalePrnProjections(mockServer)

    expect(mockServer.logger.error).toHaveBeenCalledWith({
      err: error,
      message: 'Failed to run reconcile stale PRN projections'
    })
  })
})
