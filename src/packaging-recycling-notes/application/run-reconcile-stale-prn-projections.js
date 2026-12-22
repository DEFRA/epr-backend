import { reconcileStalePrnProjections } from './reconcile-stale-prn-projections.js'
import { seedLedgerCheckpoints } from './seed-ledger-checkpoints.js'

/** @import { StartedServer } from '#common/hapi-types.js' */
/** @import { WasteBalanceLedgerId } from '#waste-balances/index.js' */
/** @import { Deps, DriftReport } from './reconcile-stale-prn-projections.js' */

const LOCK_NAME = 'reconcile-stale-prn-projections'

/** @param {DriftReport} report */
const formatReport = (report) =>
  [
    'Stale PRN projection:',
    `prnId=${report.prnId}`,
    `prnNumber=${report.prnNumber}`,
    `currentStatus=${report.currentStatus}`,
    `lastAppliedEventNumber=${report.lastAppliedEventNumber}`,
    `unapplied=${report.unappliedCount}`,
    `minUnappliedNumber=${report.minUnappliedNumber}`,
    `wouldBecomeStatus=${report.wouldBecomeStatus}`
  ].join(' ')

/** @param {WasteBalanceLedgerId} ledgerId */
const formatLedgerId = (ledgerId) =>
  [
    `organisationNumber=${ledgerId.organisationNumber}`,
    `registrationNumber=${ledgerId.registrationNumber}`,
    `accreditationNumber=${ledgerId.accreditationNumber}`,
    `year=${ledgerId.year}`
  ].join(' ')

/**
 * @param {StartedServer} server
 * @returns {Deps}
 */
const buildDependencies = (server) => ({
  prnRepository: server.app.packagingRecyclingNotesRepository,
  checkpointsRepository: server.app.prnLedgerCheckpointsRepository,
  service: server.app.wasteBalanceService
})

/** @param {StartedServer} server */
const runReconcile = async (server) => {
  const deps = buildDependencies(server)

  const seeded = await seedLedgerCheckpoints(deps)
  server.logger.info({
    message: `Seeded stale PRN sweep ledgers: ledgers=${seeded.length}`
  })

  const {
    ledgers,
    moved,
    unreadable,
    checked,
    notFound,
    drifting,
    repaired,
    folded,
    stamped,
    stillDrifting,
    failed,
    notFoundPrnIds,
    reports,
    failures,
    unreadableLedgers
  } = await reconcileStalePrnProjections(deps, seeded)

  for (const report of reports) {
    server.logger.info({ message: formatReport(report) })
  }

  for (const prnId of notFoundPrnIds) {
    server.logger.info({
      message: `Stale PRN sweep could not find PRN: prnId=${prnId}`
    })
  }

  for (const { ledgerId, error } of unreadableLedgers) {
    server.logger.error({
      message: `Stale PRN sweep could not read ledger: ${formatLedgerId(ledgerId)}: ${error}`
    })
  }

  for (const failure of failures) {
    server.logger.error({
      message: `Reconcile failed for PRN ${failure.prnId}: ${failure.error}`
    })
  }

  server.logger.info({
    message: `Reconcile stale PRN projections: ledgers=${ledgers} moved=${moved} unreadable=${unreadable} checked=${checked} notFound=${notFound} drifting=${drifting} repaired=${repaired} folded=${folded} stamped=${stamped} stillDrifting=${stillDrifting} failed=${failed}`
  })
}

/**
 * Startup sweep for PRN projections whose stored status lags their ledger — the
 * drift a dropped write-back leaves, which the admin list and download read
 * paths never fold away (ADR-0047).
 *
 * Findings log at info, not warn: repaired drift is not an incident, and info
 * keeps it off the OpenSearch alerts. Runs under a cross-instance lock so one
 * pod per deploy sweeps.
 *
 * @param {StartedServer} server
 */
export const runReconcileStalePrnProjections = async (server) => {
  try {
    const lock = await server.locker.lock(LOCK_NAME)
    if (!lock) {
      server.logger.info({
        message:
          'Unable to obtain lock, skipping reconcile stale PRN projections'
      })
      return
    }
    try {
      await runReconcile(server)
    } finally {
      await lock.free()
    }
  } catch (error) {
    server.logger.error({
      err: error,
      message: 'Failed to run reconcile stale PRN projections'
    })
  }
}
