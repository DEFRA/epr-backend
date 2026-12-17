import Boom from '@hapi/boom'

import { prnMetrics } from './metrics.js'
import {
  logWasteBalanceUpdate,
  toTransitionError
} from './update-status-reporting.js'
import {
  CANCELLED_PRN_STATUSES,
  PRN_STATUS
} from '#packaging-recycling-notes/domain/model.js'
import {
  decidePrnTransition,
  withIssuedNumber
} from '#packaging-recycling-notes/domain/prn-transition.js'
import { selectObligationYearForAcceptance } from '#packaging-recycling-notes/domain/obligation-year.js'
import { resolvePool } from '#packaging-recycling-notes/domain/resolve-pool.js'
import {
  LEDGER_EVENT_KIND,
  POOL
} from '#waste-balances/repository/ledger-schema.js'
import { createWasteBalanceService } from '#waste-balances/application/waste-balance-service.js'
import { applyCatchupEventsToPrn } from '#packaging-recycling-notes/domain/apply-catchup-events-to-prn.js'
import { prnLedgerId } from '#packaging-recycling-notes/domain/ledger-id.js'
import { toIssuingAccreditation } from '#packaging-recycling-notes/domain/issuing-accreditation.js'
import { reservePrnNumber } from './reserve-prn-number.js'
import { accreditationForYear } from '#organisation-read-model/index.js'

/**
 * @typedef {import('#packaging-recycling-notes/repository/port.js').PackagingRecyclingNotesRepository} PackagingRecyclingNotesRepository
 * @typedef {ReturnType<typeof createWasteBalanceService>} WasteBalanceService
 * @typedef {import('#waste-balances/application/waste-balance-service.js').BalanceForUpdate} BalanceForUpdate
 * @typedef {import('#waste-balances/domain/commands.js').BalanceEvent} BalanceEvent
 * @typedef {import('#organisation-read-model/index.js').OrganisationReadRepository} OrganisationReadRepository
 * @typedef {import('#packaging-recycling-notes/repository/port.js').AccreditationNumbers} AccreditationNumbers
 * @typedef {import('#packaging-recycling-notes/domain/issuing-accreditation.js').IssuingAccreditation} IssuingAccreditation
 * @typedef {import('#packaging-recycling-notes/domain/model.js').PackagingRecyclingNote} PackagingRecyclingNote
 * @typedef {import('#packaging-recycling-notes/domain/model.js').PrnStatus} PrnStatus
 * @typedef {import('#waste-balances/repository/ledger-schema.js').WasteBalanceLedgerId} WasteBalanceLedgerId
 * @typedef {import('#domain/organisations/numbers.js').AccreditationNumber} AccreditationNumber
 * @typedef {import('#reports/application/prn-cancellation-events.js').OnPrnCancelled} OnPrnCancelled
 */

/**
 * The transitions that resolve their pool by reading the PRN's raise event
 * rather than the accreditation: the issue (awaiting_authorisation →
 * awaiting_acceptance), the delete (→ deleted) and the cancel (→ cancelled).
 * The ringfence resolves the pool from the accreditation and records it on the
 * raise event; every later movement of the PRN reads it back, so it moves the
 * pool the raise actually drew even if the accreditation has since changed
 * (ADR-0049).
 *
 * Keyed on target status alone, which is sound only because every transition
 * currently reaching these targets moves the balance pool — the table test
 * against `PRN_TRANSITION_EFFECTS` pins that, which is why this set is
 * exported. A future transition reusing one as a target from a state that
 * moves no balance would need this gate to key on the `(from, to)` pair
 * instead.
 *
 * @type {Set<PrnStatus>}
 */
export const FOLLOW_RAISE_POOL_STATUSES = new Set([
  PRN_STATUS.AWAITING_ACCEPTANCE,
  PRN_STATUS.DELETED,
  PRN_STATUS.CANCELLED
])

/**
 * What a caller asks for: the collaborators to reach through, the PRN, the
 * accreditation the caller holds it under and the status to move it to.
 *
 * @typedef {{
 *   prnRepository: PackagingRecyclingNotesRepository,
 *   ledgerRepository: import('#waste-balances/repository/ledger-port.js').WasteBalanceLedgerRepository,
 *   organisationReadRepository: OrganisationReadRepository,
 *   prnEvents: { onCancelled: OnPrnCancelled },
 *   logger: import('#common/hapi-types.js').TypedLogger,
 *   id: string,
 *   accreditationNumbers: AccreditationNumbers,
 *   newStatus: PrnStatus,
 *   actor: import('#packaging-recycling-notes/domain/model.js').PrnActor,
 *   user: { id: string, name: string, email?: string },
 *   providedPrn?: PackagingRecyclingNote,
 *   updatedAt?: Date,
 *   obligationYear?: number
 * }} UpdatePrnStatusRequest
 */

/**
 * Everything a PRN status transition needs: the repositories and service it
 * reaches through, and the transition it is making. The identity is an
 * accreditation's: this path runs only for accredited streams. The PRN itself
 * is not here — it is loaded inside phase 1, after the balance is read for
 * update.
 *
 * @typedef {{
 *   ledgerId: WasteBalanceLedgerId & { accreditationNumber: AccreditationNumber },
 *   prnRepository: PackagingRecyclingNotesRepository,
 *   organisationReadRepository: OrganisationReadRepository,
 *   service: WasteBalanceService,
 *   logger: import('#common/hapi-types.js').TypedLogger,
 *   providedPrn?: PackagingRecyclingNote,
 *   newStatus: PrnStatus,
 *   user: { id: string, name: string, email?: string },
 *   actor: import('#packaging-recycling-notes/domain/model.js').PrnActor,
 *   now: Date,
 *   id: string,
 *   obligationYear?: number
 * }} PrnTransitionContext
 */

/**
 * Move a PRN to a new status, then report it.
 *
 * @param {UpdatePrnStatusRequest} request
 * @returns {Promise<PackagingRecyclingNote>}
 */
export async function updatePrnStatus(request) {
  const { prnEvents, logger, newStatus } = request

  const { updatedPrn, fromStatus } = await applyPrnTransition(
    await buildTransitionContext(request)
  )

  await prnMetrics.recordStatusTransition({
    fromStatus,
    toStatus: newStatus,
    material: updatedPrn.accreditation.material,
    isExport: updatedPrn.isExport,
    isDecemberWaste: updatedPrn.isDecemberWaste,
    obligationYearCarriedForward:
      updatedPrn.obligationYear > updatedPrn.accreditation.accreditationYear
  })

  try {
    await notifyPrnCancelled(prnEvents, newStatus, updatedPrn)
  } catch (error) {
    // Best-effort: the PRN transition is already committed, so don't fail the caller for a stale-notification error.
    logger.error({
      err: error,
      message: `PRN-cancellation notification failed for ${updatedPrn.id}; PRN status is already committed`
    })
  }

  return updatedPrn
}

/**
 * Whether the PRN was raised under the accreditation the caller holds it under.
 *
 * @param {PackagingRecyclingNote | null} prn
 * @param {AccreditationNumbers} numbers
 * @returns {prn is PackagingRecyclingNote}
 */
const isRaisedUnder = (prn, numbers) => {
  if (!prn) {
    return false
  }
  const raisedUnder = prnLedgerId(prn)
  return (
    raisedUnder.organisationNumber === numbers.organisationNumber &&
    raisedUnder.registrationNumber === numbers.registrationNumber &&
    raisedUnder.accreditationNumber === numbers.accreditationNumber
  )
}

/**
 * Assembles the `PrnTransitionContext` the three phases run on.
 *
 * @param {UpdatePrnStatusRequest} request
 * @returns {Promise<PrnTransitionContext>}
 */
async function buildTransitionContext({
  prnRepository,
  ledgerRepository,
  organisationReadRepository,
  logger,
  newStatus,
  actor,
  accreditationNumbers,
  user,
  id,
  updatedAt,
  obligationYear,
  providedPrn
}) {
  const stored = providedPrn ?? (await prnRepository.findById(id))

  if (!isRaisedUnder(stored, accreditationNumbers)) {
    throw Boom.notFound(`PRN not found: ${id}`)
  }

  return {
    prnRepository,
    organisationReadRepository,
    service: createWasteBalanceService(ledgerRepository),
    logger,
    providedPrn,
    newStatus,
    actor,
    ledgerId: prnLedgerId(stored),
    user,
    now: updatedAt ?? new Date(),
    id,
    obligationYear
  }
}

/**
 * A PRN status transition, as the three phases it is and nothing else: gather
 * the state and context, rule on the transition, then persist what the ruling
 * named.
 *
 * The ruling comes back on exactly one of three arms, so phases 1 and 2 are the
 * same lines whichever it is and the two persist paths diverge only at the end.
 *
 * @param {PrnTransitionContext} ctx
 * @returns {Promise<{ updatedPrn: PackagingRecyclingNote, fromStatus: PrnStatus }>}
 */
async function applyPrnTransition(ctx) {
  const { newStatus, actor, user, now, ledgerId, obligationYear } = ctx

  // Phase 1 — gather.
  const { balance, append, prn, issuance, pool } =
    await gatherTransitionState(ctx)
  const fromStatus = prn.status.currentStatus

  // Phase 2 — decide. The only place the transition rules compose, and pure:
  // everything it rules against was gathered above and is passed in.
  const outcome = decidePrnTransition({
    fromStatus,
    newStatus,
    actor,
    accreditation: issuance?.accreditation,
    accreditationYear: prn.accreditation.accreditationYear,
    now,
    balance,
    payload: buildCommandPayload(prn, obligationYear, pool),
    updatedBy: { id: user.id, name: user.name }
  })

  if ('error' in outcome) {
    throw toTransitionError(outcome.error, ledgerId.accreditationNumber)
  }

  // Phase 3 — persist, on whichever arm the ruling named.
  if ('statusChange' in outcome) {
    return {
      updatedPrn: await persistStatusChange(ctx, {
        prn,
        statusChange: outcome.statusChange
      }),
      fromStatus
    }
  }

  const { numbered, balanceEvents } = await numberIssuance(ctx, {
    prn,
    issuance,
    balanceEvents: outcome.balanceEvents
  })

  const events = await append(balanceEvents)

  return {
    updatedPrn: await persistProjectedPrn(ctx, {
      prn: numbered,
      fromStatus,
      events
    }),
    fromStatus
  }
}

/**
 * Phase 1 — gather. The balance is read for update first and every other read
 * follows it. The reads of the PRN's events go through it, so none of them is
 * older than the head the events would land on. That ordering is why the PRN is
 * loaded here rather than handed in.
 *
 * @param {PrnTransitionContext} ctx
 * @returns {Promise<Pick<BalanceForUpdate, 'balance' | 'append'> & {
 *   prn: PackagingRecyclingNote,
 *   issuance: { accreditation: IssuingAccreditation } | undefined,
 *   pool: import('#waste-balances/repository/ledger-schema.js').Pool | undefined
 * }>}
 */
async function gatherTransitionState(ctx) {
  const { service, organisationReadRepository, newStatus, ledgerId, user } = ctx

  const balanceForUpdate = await service.readBalanceForUpdate(ledgerId, user)
  const { balance, append } = balanceForUpdate

  const prn = await loadPrn(ctx, balanceForUpdate)

  // The accreditation is read when the transition needs it, keyed on the
  // transition's target status: `awaiting_acceptance` is the issue, which
  // stamps the PRN number from it, and `awaiting_authorisation` is the
  // ringfence (its only route in is from `draft`), read there solely for a
  // December-declared PRN to resolve the pool it debits. Every later movement
  // of that PRN resolves its pool from the raise event, so the issue's read
  // serves the number alone and a reversal reads none; a PRN that never
  // declared December waste draws the general balance, so it reads none
  // either.
  const needsAccreditation =
    newStatus === PRN_STATUS.AWAITING_ACCEPTANCE ||
    (prn.isDecemberWaste && newStatus === PRN_STATUS.AWAITING_AUTHORISATION)
  const accreditation = needsAccreditation
    ? await findIssuingAccreditation(organisationReadRepository, prn)
    : undefined

  const issuance =
    newStatus === PRN_STATUS.AWAITING_ACCEPTANCE && accreditation
      ? { accreditation }
      : undefined

  const pool = await resolveTransitionPool(newStatus, balanceForUpdate, {
    prn,
    accreditation
  })

  return { balance, append, prn, issuance, pool }
}

/**
 * The accreditation the PRN was raised against, as the organisation read model
 * serves it now.
 *
 * @param {OrganisationReadRepository} organisationReadRepository
 * @param {PackagingRecyclingNote} prn
 * @returns {Promise<IssuingAccreditation>}
 */
async function findIssuingAccreditation(organisationReadRepository, prn) {
  const { organisationNumber, registrationNumber, accreditationNumber } =
    prnLedgerId(prn)
  const year = prn.accreditation.accreditationYear
  const organisation =
    await organisationReadRepository.findByOrganisationNumberInYear(
      organisationNumber,
      year
    )
  const registration = organisation?.registrations[registrationNumber]
  const accreditation = registration && accreditationForYear(registration, year)
  if (
    !registration ||
    accreditation?.accreditationNumber !== accreditationNumber
  ) {
    throw Boom.notFound(`Accreditation not found: ${accreditationNumber}`)
  }
  return toIssuingAccreditation(registration, accreditation)
}

/**
 * The pool a transition's balance movement draws on, or `undefined` when it
 * touches none. The ringfence resolves it for every PRN and records it on the
 * raise: from the accreditation for a December declaration that accrues one,
 * the constant `general` otherwise, which needs no accreditation, so a
 * non-December raise reads none. The issue and the reversals read it back off
 * the PRN's raise event, so every movement of the PRN draws the pool the raise
 * recorded even if the accreditation has since changed, which is what ADR-0049
 * mandates (PAE-1977). Accept and reject move no balance, so they resolve none.
 *
 * @param {PrnStatus} newStatus
 * @param {BalanceForUpdate} balanceForUpdate
 * @param {Object} gathered
 * @param {PackagingRecyclingNote} gathered.prn
 * @param {IssuingAccreditation} [gathered.accreditation]
 * @returns {Promise<import('#waste-balances/repository/ledger-schema.js').Pool | undefined>}
 */
async function resolveTransitionPool(
  newStatus,
  balanceForUpdate,
  { prn, accreditation }
) {
  if (FOLLOW_RAISE_POOL_STATUSES.has(newStatus)) {
    return readRaisePool(balanceForUpdate, prn.id)
  }
  if (newStatus === PRN_STATUS.AWAITING_AUTHORISATION) {
    return prn.isDecemberWaste && accreditation !== undefined
      ? resolvePool({ isDecemberWaste: true, accreditation })
      : POOL.GENERAL
  }
  return undefined
}

/**
 * The pool the PRN's raise recorded, read off its `prn-created` event. The whole
 * PRN history is scanned from the start rather than the read watermark, because
 * the raise is the earliest event and its followers must find it whatever the
 * projection has folded. An absent pool means only a raise recorded before the
 * pool dimension existed; a current general raise states `general` explicitly
 * (`resolvePool` never returns `undefined`). Either routes the movement to the
 * general pool, as the closing-balance reader coalesces an absent pool to
 * general.
 *
 * @param {BalanceForUpdate} balanceForUpdate
 * @param {string} prnId
 * @returns {Promise<import('#waste-balances/repository/ledger-schema.js').Pool | undefined>}
 */
async function readRaisePool(balanceForUpdate, prnId) {
  const events = await balanceForUpdate.prnEventsAtHead({
    prnId,
    afterEventNumber: 0
  })
  const raise = events.find(
    (event) => event.kind === LEDGER_EVENT_KIND.PRN_CREATED
  )
  return raise === undefined
    ? undefined
    : /** @type {{ pool?: import('#waste-balances/repository/ledger-schema.js').Pool }} */ (
        raise.payload
      ).pool
}

/**
 * The PRN the transition rules against, brought current with the head by folding
 * on the events it has not yet seen.
 *
 * @param {PrnTransitionContext} ctx
 * @param {BalanceForUpdate} balanceForUpdate
 * @returns {Promise<PackagingRecyclingNote>}
 */
async function loadPrn({ prnRepository, id, providedPrn }, balanceForUpdate) {
  // Found by buildTransitionContext; PRNs are never removed.
  const stored = /** @type {PackagingRecyclingNote} */ (
    providedPrn ?? (await prnRepository.findById(id))
  )

  const unseenEvents = await balanceForUpdate.prnEventsAtHead({
    prnId: stored.id,
    afterEventNumber: stored.lastAppliedEventNumber ?? 0
  })

  return applyCatchupEventsToPrn(stored, unseenEvents)
}

/**
 * The waste-balance command the ruling is made against: which PRN, how much,
 * and — on acceptance only — the obligation year the caller chose.
 *
 * The positive-amount invariant is asserted here, where the amount is read off
 * the PRN, because that is the document it is an invariant of: tonnage is
 * validated positive at the route and in the PRN schema. A non-positive one is
 * corruption rather than client error, so it surfaces as a 500 rather than
 * slipping past the deciders' `<` sufficiency check. `NaN` is the only value
 * that passes that check, so it is refused by name.
 *
 * The pool is written wherever `resolveTransitionPool` resolved one: on every
 * raise (from the accreditation for a December declaration that accrues one,
 * the constant `general` otherwise) and read back off the raise event onto
 * every issue and reversal. It is omitted where none was resolved: on a
 * transition that moves no pool (accept, reject), and on an issue or reversal
 * whose raise predates the pool dimension. Writing `general` on an accept or
 * reject would be a falsehood on a December PRN, and nothing reads it anyway. A
 * reader coalesces an absent pool to `general`, as it does a pre-feature event,
 * so an omitted general is read exactly as the flag's absence was (ADR-0049).
 *
 * @param {PackagingRecyclingNote} prn
 * @param {number} [obligationYear]
 * @param {import('#waste-balances/repository/ledger-schema.js').Pool} [pool]
 * @returns {import('#waste-balances/repository/ledger-schema.js').PrnAcceptedPayload}
 */
function buildCommandPayload(prn, obligationYear, pool) {
  if (Number.isNaN(prn.tonnage) || prn.tonnage <= 0) {
    throw Boom.badImplementation(
      `PRN tonnage must be positive at the waste-balance write boundary; received ${prn.tonnage}`
    )
  }

  const selectedObligationYear = selectObligationYearForAcceptance(
    prn,
    obligationYear
  )

  return {
    prnId: prn.id,
    amount: prn.tonnage,
    ...(pool !== undefined && { pool }),
    ...(selectedObligationYear === undefined
      ? {}
      : { obligationYear: selectedObligationYear })
  }
}

/**
 * Phase 3, ledger arm — number an issuance. The note takes its number before
 * the event announcing it is appended, because the event states it. Every other
 * transition passes through unchanged.
 *
 * @param {PrnTransitionContext} ctx
 * @param {Object} ruled
 * @param {PackagingRecyclingNote} ruled.prn
 * @param {{ accreditation: IssuingAccreditation } | undefined} ruled.issuance
 * @param {BalanceEvent[]} ruled.balanceEvents
 * @returns {Promise<{ numbered: PackagingRecyclingNote, balanceEvents: BalanceEvent[] }>}
 */
async function numberIssuance(
  { prnRepository },
  { prn, issuance, balanceEvents }
) {
  if (!issuance) {
    return { numbered: prn, balanceEvents }
  }
  const numbered = await reservePrnNumber(prnRepository, {
    prn,
    accreditation: issuance.accreditation
  })
  return {
    numbered,
    balanceEvents: withIssuedNumber(balanceEvents, numbered.prnNumber)
  }
}

/**
 * Phase 3, ledger arm — fold the committed events onto the PRN and persist the
 * result. There is no compensation: events appended without the document
 * persisted are recovered by the read-side catch-up on the next read.
 *
 * `version` is read off the PRN as handed in rather than off the fold, because
 * the repository's optimistic-concurrency guard owns it and the fold leaves it
 * alone.
 *
 * @param {PrnTransitionContext} ctx
 * @param {Object} committed
 * @param {PackagingRecyclingNote} committed.prn
 * @param {PrnStatus} committed.fromStatus
 * @param {import('#waste-balances/repository/ledger-port.js').LedgerEvent[]} committed.events
 * @returns {Promise<PackagingRecyclingNote>}
 */
async function persistProjectedPrn(
  { prnRepository, logger, newStatus },
  { prn, fromStatus, events }
) {
  logWasteBalanceUpdate(logger, { events, prn, fromStatus, newStatus })

  const persisted = await prnRepository.persistProjection({
    projection: applyCatchupEventsToPrn(prn, events),
    expectedVersion: prn.version
  })
  if (!persisted) {
    throw Boom.badImplementation('Failed to persist PRN projection')
  }
  return persisted
}

/**
 * Phase 3, stated arm — stamp the status onto the PRN document directly, for
 * the one transition that appends nothing (DRAFT→DISCARDED). Appending no event
 * means this write contends for no ledger slot, so it is serialised against a
 * concurrent write only by the document's own version.
 *
 * It writes the watermark back rather than the status fields the fold produced,
 * which is safe only because `draft` is the one status no transition leads into:
 * a PRN still in it has appended nothing, so there is no fold to lose.
 *
 * @param {PrnTransitionContext} ctx
 * @param {Object} stated
 * @param {PackagingRecyclingNote} stated.prn
 * @param {{ to: PrnStatus, at: Date, by: import('#packaging-recycling-notes/domain/prn-transition.js').StatusChangeActor }} stated.statusChange
 * @returns {Promise<PackagingRecyclingNote>}
 */
async function persistStatusChange(
  { prnRepository, id },
  { prn, statusChange }
) {
  const updatedPrn = await prnRepository.updateStatus({
    id,
    version: prn.version,
    status: statusChange.to,
    updatedBy: statusChange.by,
    updatedAt: statusChange.at,
    lastAppliedEventNumber: prn.lastAppliedEventNumber
  })
  if (!updatedPrn) {
    throw Boom.badImplementation('Failed to update PRN status')
  }
  return updatedPrn
}

/**
 * Raises the `onCancelled` PRN event for any transition into a cancelled status, so interested domains (e.g. reports) can react; a no-op otherwise.
 *
 * @param {{ onCancelled: OnPrnCancelled }} prnEvents
 * @param {PrnStatus} newStatus
 * @param {PackagingRecyclingNote} updatedPrn
 */
async function notifyPrnCancelled(prnEvents, newStatus, updatedPrn) {
  if (!CANCELLED_PRN_STATUSES.has(newStatus)) {
    return
  }

  const issued =
    /** @type {import('#packaging-recycling-notes/domain/model.js').BusinessOperation} */ (
      updatedPrn.status.issued
    )

  await prnEvents.onCancelled({
    organisationNumber: updatedPrn.organisation.organisationNumber,
    registrationNumber: updatedPrn.registration.registrationNumber,
    prnId: updatedPrn.id,
    issuedAt: new Date(issued.at).toISOString()
  })
}
