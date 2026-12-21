import { applyCatchupEventsToPrn } from '#packaging-recycling-notes/domain/apply-catchup-events-to-prn.js'
import { prnLedgerId } from '#packaging-recycling-notes/domain/ledger-id.js'
import { ledgerKey } from '#waste-balances/index.js'

/**
 * @typedef {import('#packaging-recycling-notes/repository/port.js').PackagingRecyclingNotesRepository} PackagingRecyclingNotesRepository
 * @typedef {import('#packaging-recycling-notes/repository/ledger-checkpoints/port.js').PrnLedgerCheckpointsRepository} PrnLedgerCheckpointsRepository
 * @typedef {import('#packaging-recycling-notes/repository/ledger-checkpoints/port.js').LedgerCheckpoint} LedgerCheckpoint
 * @typedef {import('#packaging-recycling-notes/application/get-projected-prn.js').WasteBalanceService} WasteBalanceService
 * @typedef {import('#packaging-recycling-notes/domain/model.js').PackagingRecyclingNote} PackagingRecyclingNote
 */

/**
 * @typedef {Object} DriftReport
 * @property {string} prnId
 * @property {string | null} prnNumber
 * @property {string} currentStatus - the status the stored projection carries
 * @property {number | undefined} lastAppliedEventNumber - the stored watermark
 * @property {number} unappliedCount - events past the watermark for this PRN
 * @property {number} minUnappliedNumber - the first unapplied event's slot
 * @property {string} wouldBecomeStatus - the status the fold would settle on
 */

/**
 * @typedef {Object} Deps
 * @property {PackagingRecyclingNotesRepository} prnRepository
 * @property {PrnLedgerCheckpointsRepository} checkpointsRepository
 * @property {WasteBalanceService} service
 */

/**
 * @param {PackagingRecyclingNote} prn
 * @param {*[]} catchupEvents - ascending by slot number
 * @param {PackagingRecyclingNote} projection - the folded document
 * @returns {DriftReport}
 */
const buildReport = (prn, catchupEvents, projection) => ({
  prnId: prn.id,
  prnNumber: prn.prnNumber ?? null,
  currentStatus: prn.status.currentStatus,
  lastAppliedEventNumber: prn.lastAppliedEventNumber,
  unappliedCount: catchupEvents.length,
  minUnappliedNumber: catchupEvents[0].number,
  wouldBecomeStatus: projection.status.currentStatus
})

/**
 * The events a stored projection has yet to apply: everything on its PRN's
 * stream past the watermark it carries, read once the ledger reaches
 * `ledgerVersion`. A missing watermark reads as `0`.
 *
 * @param {PackagingRecyclingNote} prn
 * @param {number} ledgerVersion
 * @param {WasteBalanceService} service
 */
const unappliedEventsFor = (prn, ledgerVersion, service) =>
  service.prnCatchupEvents({
    ...prnLedgerId(prn),
    prnId: prn.id,
    afterEventNumber: prn.lastAppliedEventNumber ?? 0,
    minimumVersion: ledgerVersion
  })

/**
 * Runs a repository write and maps its result to a repair outcome. A `null`
 * return (the PRN was deleted after detection) and a Boom rejection (a version
 * conflict or watermark regression the repository has already logged) both mean
 * the drift stands for the next run, so both collapse to `stillDrifting`. Any
 * other error is unexpected and unlogged, so it propagates to be surfaced as a
 * failure.
 *
 * @param {() => Promise<PackagingRecyclingNote | null>} write
 * @returns {Promise<'repaired' | 'stillDrifting'>}
 */
const persistOutcome = async (write) => {
  try {
    const persisted = await write()
    return persisted ? 'repaired' : 'stillDrifting'
  } catch (err) {
    if (/** @type {*} */ (err)?.isBoom) {
      return 'stillDrifting'
    }
    throw err
  }
}

/**
 * Repairs status-changing drift by persisting the full fold under the version
 * CAS and watermark guard: the stored status is wrong, so the whole projection
 * is rewritten.
 *
 * @param {PackagingRecyclingNotesRepository} prnRepository
 * @param {PackagingRecyclingNote} prn
 * @param {PackagingRecyclingNote} projection
 * @returns {Promise<'repaired' | 'stillDrifting'>}
 */
const repair = (prnRepository, prn, projection) =>
  persistOutcome(() =>
    prnRepository.persistProjection({
      projection,
      expectedVersion: prn.version
    })
  )

/**
 * Retires benign drift by stamping only the watermark the fold settled on,
 * under the same CAS and guard. The stored status already matches the fold, so
 * writing the full projection would churn `updatedAt` and duplicate the history
 * for no gain; advancing the watermark alone brings the PRN current and leaves
 * the sweep for good.
 *
 * @param {PackagingRecyclingNotesRepository} prnRepository
 * @param {PackagingRecyclingNote} prn
 * @param {PackagingRecyclingNote} projection
 * @returns {Promise<'repaired' | 'stillDrifting'>}
 */
const stampWatermark = (prnRepository, prn, projection) =>
  persistOutcome(() =>
    prnRepository.updateWatermark({
      id: prn.id,
      version: prn.version,
      lastAppliedEventNumber: /** @type {number} */ (
        projection.lastAppliedEventNumber
      )
    })
  )

/**
 * Reconciles one PRN by id, as the ledger stood at `ledgerVersion`. Reads it
 * point-wise from the primary, folds any events past its watermark, and
 * persists the correction. Both reads see every write up to that version, so
 * a PRN read as `vanished` was deleted and one read as `current` has nothing
 * unapplied.
 *
 * @param {string} id
 * @param {number} ledgerVersion
 * @param {Deps} deps
 * @returns {Promise<{ outcome: string, report?: DriftReport, repairKind?: 'fold' | 'watermark' }>}
 */
const reconcileOne = async (id, ledgerVersion, { prnRepository, service }) => {
  const prn = await prnRepository.findById(id, { fromPrimary: true })
  if (!prn) {
    return { outcome: 'vanished' }
  }

  const catchupEvents = await unappliedEventsFor(prn, ledgerVersion, service)
  if (catchupEvents.length === 0) {
    return { outcome: 'current' }
  }

  const projection = applyCatchupEventsToPrn(prn, catchupEvents)
  const report = buildReport(prn, catchupEvents, projection)

  // Status-changing drift (the frozen minority) is repaired by the full fold;
  // benign watermark-behind drift (status already correct) is retired by a
  // watermark-only stamp, so its history and audit fields are left untouched.
  // The kind is reported so the two populations stay legible in the summary.
  const statusUnchanged =
    projection.status.currentStatus === prn.status.currentStatus
  const repairKind = statusUnchanged ? 'watermark' : 'fold'
  const outcome = await (statusUnchanged
    ? stampWatermark(prnRepository, prn, projection)
    : repair(prnRepository, prn, projection))
  return { outcome, report, repairKind }
}

/**
 * The listed ledgers that have events past their checkpoint. A ledger whose
 * version equals its checkpoint has no event the sweep has not seen, so none
 * of its PRNs can have drifted since.
 *
 * @param {LedgerCheckpoint[]} checkpoints
 * @param {WasteBalanceService} service
 */
const movedLedgers = async (checkpoints, service) => {
  const versions = new Map(
    (
      await service.ledgerVersions(
        checkpoints.map((checkpoint) => checkpoint.ledgerId)
      )
    ).map(({ ledgerId, version }) => [ledgerKey(ledgerId), version])
  )
  return checkpoints.filter(
    ({ ledgerId, eventNumber }) =>
      (versions.get(ledgerKey(ledgerId)) ?? 0) > eventNumber
  )
}

/**
 * What a sweep has found so far, across every ledger it has read.
 *
 * @typedef {Object} Findings
 * @property {{ drifting: number, repaired: number, folded: number, stamped: number, stillDrifting: number, failed: number }} tally
 * @property {DriftReport[]} reports
 * @property {Array<{ prnId: string, error: string }>} failures
 */

/**
 * Reconciles one PRN and records what it found. A PRN still drifting, or one
 * whose reconcile threw, leaves its ledger unsettled.
 *
 * @param {string} id
 * @param {number} ledgerVersion
 * @param {Deps} deps
 * @param {Findings} findings
 * @returns {Promise<boolean>} whether the PRN is settled
 */
const checkPrn = async (
  id,
  ledgerVersion,
  deps,
  { tally, reports, failures }
) => {
  try {
    const { outcome, report, repairKind } = await reconcileOne(
      id,
      ledgerVersion,
      deps
    )
    if (report) {
      reports.push(report)
      tally.drifting += 1
    }
    if (outcome === 'repaired') {
      tally.repaired += 1
      tally[repairKind === 'fold' ? 'folded' : 'stamped'] += 1
    } else if (outcome === 'stillDrifting') {
      tally.stillDrifting += 1
      return false
    } else {
      // 'current' and 'vanished' leave nothing to repair.
    }
    return true
  } catch (err) {
    failures.push({ prnId: id, error: String(err) })
    tally.failed += 1
    return false
  }
}

/**
 * Checks every PRN named by a ledger's events past its checkpoint, and moves
 * the checkpoint to the version read once every one of them is settled.
 *
 * @param {LedgerCheckpoint} checkpoint
 * @param {Deps} deps
 * @param {Findings} findings
 * @returns {Promise<number>} how many PRNs it checked
 */
const sweepLedger = async ({ ledgerId, eventNumber }, deps, findings) => {
  const { version, value: prnIds } = await deps.service.prnIdsInLedgerAfter(
    ledgerId,
    eventNumber
  )
  let settled = true

  for (const id of prnIds) {
    const prnSettled = await checkPrn(id, version, deps, findings)
    settled = settled && prnSettled
  }

  if (settled) {
    await deps.checkpointsRepository.advance(ledgerId, version)
  }
  return prnIds.length
}

/**
 * Reconciles the PRN projections whose stored status lags their ledger — the
 * drift a dropped write-back leaves behind, which the list/download read paths
 * never fold away (ADR-0047).
 *
 * Only a ledger with events past its checkpoint is read. Its PRNs named by
 * those events are re-read one by one through the validated catch-up path in
 * `reconcileOne`, and each fold is persisted under the repository's version
 * CAS and watermark guard, so a lost race is left for the next run rather than
 * forced. A PRN deleted since its event, or already level, is a benign skip;
 * an unreadable document or unmappable event fails only its own PRN
 * (`failed`). The ledger's checkpoint moves to the version it was read at once
 * every PRN it names is current, repaired or gone, and stays where it was
 * while any is still drifting or failed, so the next run checks them again.
 *
 * @param {Deps} deps
 */
export const reconcileStalePrnProjections = async (deps) => {
  /** @type {Findings} */
  const findings = {
    tally: {
      drifting: 0,
      repaired: 0,
      folded: 0,
      stamped: 0,
      stillDrifting: 0,
      failed: 0
    },
    reports: [],
    failures: []
  }

  const checkpoints = await deps.checkpointsRepository.findAll()
  const moved = await movedLedgers(checkpoints, deps.service)
  let checked = 0

  for (const checkpoint of moved) {
    checked += await sweepLedger(checkpoint, deps, findings)
  }

  return {
    ledgers: checkpoints.length,
    moved: moved.length,
    checked,
    ...findings.tally,
    reports: findings.reports,
    failures: findings.failures
  }
}
