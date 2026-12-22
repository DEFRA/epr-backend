import { applyCatchupEventsToPrn } from '#packaging-recycling-notes/domain/apply-catchup-events-to-prn.js'
import { prnLedgerId } from '#packaging-recycling-notes/domain/ledger-id.js'
import { ledgerKey } from '#waste-balances/index.js'

/**
 * @typedef {import('#packaging-recycling-notes/repository/port.js').PackagingRecyclingNotesRepository} PackagingRecyclingNotesRepository
 * @typedef {import('#packaging-recycling-notes/repository/ledger-checkpoints/port.js').PrnLedgerCheckpointsRepository} PrnLedgerCheckpointsRepository
 * @typedef {import('#packaging-recycling-notes/repository/ledger-checkpoints/port.js').LedgerCheckpoint} LedgerCheckpoint
 * @typedef {import('#packaging-recycling-notes/application/get-projected-prn.js').WasteBalanceService} WasteBalanceService
 * @typedef {import('#packaging-recycling-notes/domain/model.js').PackagingRecyclingNote} PackagingRecyclingNote
 * @typedef {import('#waste-balances/index.js').WasteBalanceLedgerId} WasteBalanceLedgerId
 * @typedef {Awaited<ReturnType<WasteBalanceService['prnIdsInLedgerAfter']>>} PrnIdsRead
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
 * Reconciles one PRN by id, as the ledger stood at `ledgerVersion`: folds any
 * events past its watermark, and persists the correction. The PRN may be read
 * from a secondary that lags. A stale copy that looks drifted loses its version
 * check, so it is `stillDrifting`. One that looks `current` is, because a
 * watermark only moves forward. A PRN that is `notFound` may not have reached
 * the secondary yet.
 *
 * @param {string} id
 * @param {number} ledgerVersion
 * @param {Deps} deps
 * @returns {Promise<Omit<ReconciledFinding, 'prnId'>>}
 */
const reconcileOne = async (id, ledgerVersion, { prnRepository, service }) => {
  const prn = await prnRepository.findById(id)
  if (!prn) {
    return { outcome: 'notFound' }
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
 * What the sweep found for one PRN it reconciled.
 *
 * @typedef {Object} ReconciledFinding
 * @property {string} prnId
 * @property {'current' | 'notFound' | 'repaired' | 'stillDrifting'} outcome
 * @property {DriftReport} [report]
 * @property {'fold' | 'watermark'} [repairKind]
 */

/**
 * A PRN whose reconcile threw.
 *
 * @typedef {Object} FailedFinding
 * @property {string} prnId
 * @property {'failed'} outcome
 * @property {string} error
 */

/** @typedef {ReconciledFinding | FailedFinding} PrnFinding */

/**
 * @param {PrnFinding} finding
 * @returns {finding is FailedFinding}
 */
const isFailed = (finding) => finding.outcome === 'failed'

/**
 * @param {PrnFinding} finding
 * @returns {finding is ReconciledFinding}
 */
const isReconciled = (finding) => !isFailed(finding)

/**
 * Reconciles one PRN. A PRN whose reconcile threw is `failed`, with the error.
 *
 * @param {string} id
 * @param {number} ledgerVersion
 * @param {Deps} deps
 * @returns {Promise<PrnFinding>}
 */
const checkPrn = async (id, ledgerVersion, deps) => {
  try {
    return { prnId: id, ...(await reconcileOne(id, ledgerVersion, deps)) }
  } catch (err) {
    return { prnId: id, outcome: 'failed', error: String(err) }
  }
}

/**
 * A PRN not found, one still drifting, or one whose reconcile threw leaves its
 * ledger unsettled.
 *
 * @param {PrnFinding} finding
 */
const isSettled = ({ outcome }) =>
  outcome === 'current' || outcome === 'repaired'

/**
 * A listed ledger with no event past its checkpoint. None of its PRNs can have
 * drifted since the sweep last checked it.
 *
 * @typedef {{ outcome: 'unmoved' }} UnmovedLedger
 */

/**
 * A ledger with events past its checkpoint, and what the sweep found for each
 * PRN they name.
 *
 * @typedef {{ outcome: 'moved', findings: PrnFinding[] }} MovedLedger
 */

/**
 * A ledger whose read threw, so none of its PRNs was checked.
 *
 * @typedef {{ outcome: 'unreadable', ledgerId: WasteBalanceLedgerId, error: string }} UnreadableLedger
 */

/** @typedef {UnmovedLedger | MovedLedger | UnreadableLedger} LedgerFinding */

/**
 * @param {LedgerFinding} finding
 * @returns {finding is MovedLedger}
 */
const isMoved = (finding) => finding.outcome === 'moved'

/**
 * @param {LedgerFinding} finding
 * @returns {finding is UnreadableLedger}
 */
const isUnreadable = (finding) => finding.outcome === 'unreadable'

/**
 * Checks every PRN named by a moved ledger's events past its checkpoint, and
 * moves the checkpoint to the version read once every one of them is settled.
 *
 * @param {LedgerCheckpoint} checkpoint
 * @param {PrnIdsRead} read
 * @param {Deps} deps
 * @returns {Promise<MovedLedger>}
 */
const checkMovedLedger = async (
  { ledgerId },
  { version, value: prnIds },
  deps
) => {
  const findings = await Array.fromAsync(prnIds, (id) =>
    checkPrn(id, version, deps)
  )

  if (findings.every(isSettled)) {
    await deps.checkpointsRepository.advance(ledgerId, version)
  }
  return { outcome: 'moved', findings }
}

/**
 * Sweeps one listed ledger. A ledger whose read threw is `unreadable`, with
 * the error, and keeps its checkpoint.
 *
 * @param {LedgerCheckpoint} checkpoint
 * @param {Deps} deps
 * @returns {Promise<LedgerFinding>}
 */
const sweepLedger = async (checkpoint, deps) => {
  const { ledgerId, checkedUpTo } = checkpoint
  /** @type {PrnIdsRead} */
  let read
  try {
    read = await deps.service.prnIdsInLedgerAfter(ledgerId, checkedUpTo)
  } catch (err) {
    return { outcome: 'unreadable', ledgerId, error: String(err) }
  }

  return read.version > checkedUpTo
    ? checkMovedLedger(checkpoint, read, deps)
    : { outcome: 'unmoved' }
}

/**
 * @template {PrnFinding} F
 * @param {F[]} findings
 * @param {(finding: F) => boolean} predicate
 */
const countOf = (findings, predicate) => findings.filter(predicate).length

/**
 * The sweep's tally, PRNs not found, drift reports and failures, from what it
 * found for each PRN.
 *
 * @param {PrnFinding[]} findings
 */
const summarise = (findings) => {
  const reconciled = findings.filter(isReconciled)
  const repaired = reconciled.filter(({ outcome }) => outcome === 'repaired')
  const notFound = reconciled.filter(({ outcome }) => outcome === 'notFound')
  const failed = findings.filter(isFailed)
  return {
    notFound: notFound.length,
    drifting: countOf(reconciled, ({ report }) => report !== undefined),
    repaired: repaired.length,
    folded: countOf(repaired, ({ repairKind }) => repairKind === 'fold'),
    stamped: countOf(repaired, ({ repairKind }) => repairKind === 'watermark'),
    stillDrifting: countOf(
      reconciled,
      ({ outcome }) => outcome === 'stillDrifting'
    ),
    failed: failed.length,
    notFoundPrnIds: notFound.map(({ prnId }) => prnId),
    reports: reconciled.flatMap(({ report }) => (report ? [report] : [])),
    failures: failed.map(({ prnId, error }) => ({ prnId, error }))
  }
}

/**
 * The checkpoints of the ledgers in `justListed` that `listed` lacks, because
 * the secondary it was read from has not caught up with their listing. Each is
 * swept from 0, which at worst checks its PRNs again.
 *
 * @param {LedgerCheckpoint[]} listed
 * @param {WasteBalanceLedgerId[]} justListed
 * @returns {LedgerCheckpoint[]}
 */
const checkpointsNotYetShown = (listed, justListed) => {
  const shown = new Set(listed.map(({ ledgerId }) => ledgerKey(ledgerId)))
  return justListed
    .filter((ledgerId) => !shown.has(ledgerKey(ledgerId)))
    .map((ledgerId) => ({ ledgerId, checkedUpTo: 0 }))
}

/**
 * Reconciles the PRN projections whose stored status lags their ledger — the
 * drift a dropped write-back leaves behind, which the list/download read paths
 * never fold away (ADR-0047).
 *
 * Each listed ledger is asked for the PRNs its events past its checkpoint name.
 * Those PRNs are re-read one by one through the validated catch-up path in
 * `reconcileOne`, and each fold is persisted under the repository's version
 * CAS and watermark guard, so a lost race is left for the next run rather than
 * forced. A PRN already level is a benign skip; an unreadable document or
 * unmappable event fails only its own PRN (`failed`). The ledger's checkpoint
 * moves to the version it was read at once every PRN it names is current or
 * repaired, and stays where it was while any is not found, still drifting or
 * failed, so the next run checks them again. A
 * ledger whose read throws (`unreadable`) keeps its checkpoint too, and stops
 * no other ledger being checked.
 *
 * @param {Deps} deps
 * @param {WasteBalanceLedgerId[]} [justListed] - the ledgers the seed has just
 *   listed, which a lagging secondary may not show yet
 */
export const reconcileStalePrnProjections = async (deps, justListed = []) => {
  const listed = await deps.checkpointsRepository.findAll()
  const checkpoints = [...listed, ...checkpointsNotYetShown(listed, justListed)]
  const swept = await Array.fromAsync(checkpoints, (checkpoint) =>
    sweepLedger(checkpoint, deps)
  )
  const moved = swept.filter(isMoved)
  const unreadable = swept.filter(isUnreadable)
  const findings = moved.flatMap((ledger) => ledger.findings)

  return {
    ledgers: checkpoints.length,
    moved: moved.length,
    unreadable: unreadable.length,
    checked: findings.length,
    ...summarise(findings),
    unreadableLedgers: unreadable.map(({ ledgerId, error }) => ({
      ledgerId,
      error
    }))
  }
}
