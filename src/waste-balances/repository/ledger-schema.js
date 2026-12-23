/** @import {SummaryLogFileId} from '#summary-logs/domain/ids.js' */
import Joi from 'joi'

import { yearSchema } from '#common/validation/year-schema.js'

/** @import { Year } from '#common/helpers/dates/year.js' */
/** @import { AccreditationNumber, RequiredNumbers } from '#domain/organisations/numbers.js' */

export const LEDGER_EVENT_KIND = Object.freeze({
  SUMMARY_LOG_SUBMITTED: 'summary-log-submitted',
  PRN_CREATED: 'prn-created',
  PRN_ISSUED: 'prn-issued',
  PRN_CREATION_CANCELLED: 'prn-creation-cancelled',
  PRN_CANCELLED_AFTER_ISSUE: 'prn-cancelled-after-issue',
  PRN_ACCEPTED: 'prn-accepted',
  PRN_REJECTED: 'prn-rejected',
  WASTE_BALANCE_TRANSFERRED: 'waste-balance-transferred'
})

/**
 * @typedef {typeof LEDGER_EVENT_KIND[keyof typeof LEDGER_EVENT_KIND]} LedgerEventKind
 */

const kindValues = Object.values(LEDGER_EVENT_KIND)

/**
 * The balance pool a PRN raise draws on (ADR-0049). `general` is the single
 * balance every PRN drew before December waste existed; `december` is the
 * ringfenced portion an accruing accreditation's December declaration draws.
 * The year is not named because it is implicit: a December PRN is only
 * raisable within its accreditation year's declaration window. Modelled as a
 * value rather than a boolean flag so a future third pool is a one-line
 * addition here rather than a second flag to reconcile.
 */
export const POOL = Object.freeze({
  GENERAL: 'general',
  DECEMBER: 'december'
})

/**
 * @typedef {typeof POOL[keyof typeof POOL]} Pool
 */

/**
 * What clients call each pool: the December and non-December waste balances
 * the frontend shows.
 */
export const WASTE_BALANCE_NAME = Object.freeze(
  /** @type {const} */ ({ DECEMBER: 'december', NON_DECEMBER: 'nonDecember' })
)

/**
 * @typedef {(typeof WASTE_BALANCE_NAME)[keyof typeof WASTE_BALANCE_NAME]} WasteBalanceName
 */

/**
 * @param {Pool} pool
 * @returns {WasteBalanceName}
 */
export const wasteBalanceNameOf = (pool) =>
  pool === POOL.DECEMBER
    ? WASTE_BALANCE_NAME.DECEMBER
    : WASTE_BALANCE_NAME.NON_DECEMBER

const poolValues = Object.values(POOL)

/**
 * The transfers between pools an operator may ask for. Each kind fixes the
 * pools and how the amount is worked out (see `domain/commands.js`), so a
 * client names the kind and never the pools.
 */
export const WASTE_BALANCE_TRANSFER_KIND = Object.freeze(
  /** @type {const} */ ({ DECEMBER_PART_TONNE: 'decemberPartTonne' })
)

/**
 * @typedef {typeof WASTE_BALANCE_TRANSFER_KIND[keyof typeof WASTE_BALANCE_TRANSFER_KIND]} WasteBalanceTransferKind
 */

const ACCREDITED_ONLY_KINDS = new Set([
  LEDGER_EVENT_KIND.PRN_CREATED,
  LEDGER_EVENT_KIND.PRN_ISSUED,
  LEDGER_EVENT_KIND.PRN_CREATION_CANCELLED,
  LEDGER_EVENT_KIND.PRN_CANCELLED_AFTER_ISSUE,
  LEDGER_EVENT_KIND.PRN_ACCEPTED,
  LEDGER_EVENT_KIND.PRN_REJECTED,
  LEDGER_EVENT_KIND.WASTE_BALANCE_TRANSFERRED
])

/**
 * `decemberAmount`/`decemberAvailableAmount` are the December portions of
 * `amount`/`availableAmount`, additive (general = `amount - decemberAmount`) and
 * absent until a December portion exists.
 *
 * @typedef {Object} LedgerBalanceSnapshot
 * @property {number} amount
 * @property {number} availableAmount
 * @property {number} [decemberAmount]
 * @property {number} [decemberAvailableAmount]
 */

/** @type {Readonly<LedgerBalanceSnapshot>} */
export const ZERO_BALANCE = Object.freeze({ amount: 0, availableAmount: 0 })

/**
 * Best-view actor for a ledger event. `id` always identifies the actor; `name`
 * and `email` are present only when the source carries a real value, and are
 * left absent otherwise.
 *
 * @typedef {Object} LedgerUserSummary
 * @property {string} id
 * @property {string} [name]
 * @property {string} [email]
 */

/**
 * `decemberCreditTotal` is optional: it is the December counterpart of
 * `creditTotal`, absent on a submission that credits no December tonnage and on
 * pre-feature events. Readers coalesce a missing value to 0.
 *
 * @typedef {{ summaryLogId: SummaryLogFileId, creditTotal: number, decemberCreditTotal?: number }} SummaryLogSubmittedPayload
 */

/**
 * `pool` is the balance the PRN draws on (ADR-0049), resolved from the PRN's
 * `isDecemberWaste` and whether the accreditation accrues December. Optional: it
 * is written on every raise - from the accreditation for a December declaration
 * that accrues one, the constant `general` otherwise - and read back off the
 * raise onto every issue and reversal, so all of a PRN's balance-moving events
 * agree on one pool. It is omitted on the transitions that move none (accept,
 * reject) and on events whose raise predates the pool dimension. A reader
 * coalesces an absent pool to `general`, as it does a pre-feature event.
 *
 * @typedef {{ prnId: string, amount: number, pool?: Pool }} PrnPayload
 */

/**
 * The issue event carries the number the note was issued under, so a ledger
 * read states it however far the note's own document lags. Every issue event
 * is appended with one. An issue event stored before the ledger carried the
 * number has none, and is read as a plain `PrnPayload`.
 *
 * @typedef {PrnPayload & { prnNumber: string }} PrnIssuedPayload
 */

/**
 * The acceptance event may also carry the year selected by the accepter. It
 * belongs in the event so a PRN projection can be recovered after an
 * event-first write succeeds but its projection persistence fails.
 *
 * @typedef {PrnPayload & { obligationYear?: Year }} PrnAcceptedPayload
 */

/**
 * A transfer between the pools of one balance. The total and available amounts
 * stay as they are; only the split between the pools moves.
 *
 * @typedef {{
 *   transferKind: WasteBalanceTransferKind,
 *   amount: number,
 *   fromPool: Pool,
 *   toPool: Pool
 * }} WasteBalanceTransferredPayload
 */

/**
 * A waste balance ledger is keyed by the numbers of the registration or
 * accreditation whose balance it records, and by the year it records it for.
 * A registered-only ledger's accreditation number is `null`.
 *
 * @typedef {RequiredNumbers & { year: Year }} WasteBalanceLedgerId
 */

/**
 * A ledger id plus a sequence number.
 *
 * @typedef {WasteBalanceLedgerId & { number: number }} LedgerPosition
 */

/**
 * @typedef {LedgerPosition & {
 *   kind: LedgerEventKind,
 *   payload: SummaryLogSubmittedPayload | PrnPayload | PrnIssuedPayload | PrnAcceptedPayload | WasteBalanceTransferredPayload,
 *   openingBalance: LedgerBalanceSnapshot,
 *   closingBalance: LedgerBalanceSnapshot,
 *   createdAt: Date,
 *   createdBy: LedgerUserSummary
 * }} LedgerEventFields
 */

/**
 * Shape accepted by `WasteBalanceLedgerRepository.appendEvents`: the content of
 * an event at a `LedgerPosition`. Mirrors
 * `ledgerEventInsertSchema` — keep the two in sync; the schema is the runtime
 * gate, this typedef is the check-time gate.
 *
 * @typedef {LedgerEventFields} LedgerEventInsert
 */

/**
 * Shape returned by `WasteBalanceLedgerRepository` reads: exactly what was
 * written.
 *
 * @typedef {LedgerEventFields} LedgerEvent
 */

const userSummarySchema = Joi.object({
  id: Joi.string().required(),
  name: Joi.string(),
  email: Joi.string()
})

const balanceSnapshotSchema = Joi.object({
  amount: Joi.number().required(),
  availableAmount: Joi.number().required(),
  decemberAmount: Joi.number(),
  decemberAvailableAmount: Joi.number()
})

const summaryLogPayloadSchema = Joi.object({
  summaryLogId: Joi.string().required(),
  creditTotal: Joi.number().required(),
  decemberCreditTotal: Joi.number()
})

/**
 * A `summary-log-submitted` payload worked out before the summary log is
 * submitted: every field but `summaryLogId`, each one present.
 *
 * @typedef {Required<Omit<SummaryLogSubmittedPayload, 'summaryLogId'>>} SummaryLogSubmittedTotals
 */

/**
 * Every field required, so totals saved before a payload field was added fail
 * here rather than reading the missing field as zero.
 */
export const summaryLogSubmittedTotalsSchema = summaryLogPayloadSchema
  .keys({ summaryLogId: Joi.forbidden() })
  .options({ presence: 'required' })

const prnPayloadSchema = Joi.object({
  prnId: Joi.string().required(),
  amount: Joi.number().required(),
  pool: Joi.string().valid(...poolValues),
  // `stripUnknown` would otherwise drop a misplaced number on insert in silence.
  prnNumber: Joi.any()
    .strip()
    .alter({ insert: (schema) => schema.forbidden() })
})

const prnIssuedPayloadSchema = prnPayloadSchema.keys({
  prnNumber: Joi.string().alter({ insert: (schema) => schema.required() })
})

const prnAcceptedPayloadSchema = prnPayloadSchema.keys({
  obligationYear: Joi.number().integer()
})

const wasteBalanceTransferredPayloadSchema = Joi.object({
  transferKind: Joi.string()
    .valid(...Object.values(WASTE_BALANCE_TRANSFER_KIND))
    .required(),
  amount: Joi.number().positive().required(),
  fromPool: Joi.string()
    .valid(...poolValues)
    .required(),
  toPool: Joi.string()
    .valid(...poolValues)
    .required()
})

export const ledgerIdKeys = Object.freeze({
  organisationNumber: Joi.string().required(),
  registrationNumber: Joi.string().required(),
  accreditationNumber: Joi.string().allow(null).required(),
  year: yearSchema().required()
})

/**
 * The fields of a `WasteBalanceLedgerId`, in order. Every filter, grouping and
 * key that names a ledger is built from this list, so a field added to the
 * ledger id reaches all of them.
 *
 * @type {ReadonlyArray<keyof WasteBalanceLedgerId>}
 */
const LEDGER_ID_FIELDS = Object.freeze(
  /** @type {(keyof WasteBalanceLedgerId)[]} */ (Object.keys(ledgerIdKeys))
)

/**
 * @param {WasteBalanceLedgerId} source
 * @returns {WasteBalanceLedgerId}
 */
export const pickLedgerId = (source) =>
  /** @type {WasteBalanceLedgerId} */ (
    Object.fromEntries(LEDGER_ID_FIELDS.map((field) => [field, source[field]]))
  )

/**
 * The ledger a registration's path resolves to for a year: the
 * accreditation's, or the registered-only one when the path names none.
 *
 * @param {Pick<WasteBalanceLedgerId, 'organisationNumber' | 'registrationNumber' | 'year'>} path
 * @param {{ accreditationNumber: AccreditationNumber } | null | undefined} accreditation
 * @returns {WasteBalanceLedgerId}
 */
export const ledgerIdAtPath = (
  { organisationNumber, registrationNumber, year },
  accreditation
) => ({
  organisationNumber,
  registrationNumber,
  accreditationNumber: accreditation?.accreditationNumber ?? null,
  year
})

/**
 * @param {WasteBalanceLedgerId} a
 * @param {WasteBalanceLedgerId} b
 */
export const isSameLedger = (a, b) =>
  LEDGER_ID_FIELDS.every((field) => a[field] === b[field])

/**
 * @param {WasteBalanceLedgerId} ledgerId
 * @returns {string}
 */
export const ledgerKey = (ledgerId) =>
  JSON.stringify(LEDGER_ID_FIELDS.map((field) => ledgerId[field]))

/**
 * A MongoDB `$group` `_id` naming each document's ledger.
 */
export const LEDGER_ID_GROUP_KEY = Object.freeze(
  Object.fromEntries(LEDGER_ID_FIELDS.map((field) => [field, `$${field}`]))
)

const ledgerEventBaseSchema = Joi.object({
  number: Joi.number().integer().min(1).required(),
  kind: Joi.string()
    .valid(...kindValues)
    .required(),
  payload: Joi.when('kind', {
    is: LEDGER_EVENT_KIND.SUMMARY_LOG_SUBMITTED,
    then: summaryLogPayloadSchema.required()
  })
    .when('kind', {
      is: LEDGER_EVENT_KIND.PRN_ISSUED,
      then: prnIssuedPayloadSchema.required()
    })
    .when('kind', {
      is: LEDGER_EVENT_KIND.PRN_ACCEPTED,
      then: prnAcceptedPayloadSchema.required()
    })
    .when('kind', {
      is: Joi.string().valid(
        LEDGER_EVENT_KIND.PRN_CREATED,
        LEDGER_EVENT_KIND.PRN_CREATION_CANCELLED,
        LEDGER_EVENT_KIND.PRN_CANCELLED_AFTER_ISSUE,
        LEDGER_EVENT_KIND.PRN_REJECTED
      ),
      then: prnPayloadSchema.required()
    })
    .when('kind', {
      is: LEDGER_EVENT_KIND.WASTE_BALANCE_TRANSFERRED,
      then: wasteBalanceTransferredPayloadSchema.required()
    }),
  openingBalance: balanceSnapshotSchema.required(),
  closingBalance: balanceSnapshotSchema.required(),
  createdAt: Joi.date().required(),
  createdBy: userSummarySchema.required()
}).custom((value, helpers) => {
  if (
    value.accreditationNumber === null &&
    ACCREDITED_ONLY_KINDS.has(value.kind)
  ) {
    return helpers.error('any.custom', {
      message:
        'PRN and transfer events are invalid in registered-only ledgers (accreditationNumber is null)'
    })
  }
  return value
})

export const ledgerEventInsertSchema = ledgerEventBaseSchema
  .keys(ledgerIdKeys)
  .tailor('insert')

export const ledgerEventReadSchema = ledgerEventBaseSchema.keys(ledgerIdKeys)
