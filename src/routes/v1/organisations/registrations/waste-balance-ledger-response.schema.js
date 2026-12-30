import Joi from 'joi'

import {
  LEDGER_EVENT_KIND,
  WASTE_BALANCE_NAME,
  WASTE_BALANCE_TRANSFER_KIND
} from '#waste-balances/index.js'

/**
 * A `kind` with its own name in the OpenAPI document. A label would replace the
 * path in a validation error, so the name is metadata, which hapi-swagger reads
 * only on an alternative.
 *
 * @param {string} name
 * @param {readonly string[]} kinds
 */
const kindSchema = (name, kinds) =>
  Joi.alternatives(
    Joi.string()
      .valid(...kinds)
      .meta({ swaggerLabel: name })
  ).required()

const balanceSchema = Joi.object({
  total: Joi.number().required(),
  available: Joi.number().required(),
  // Present only when the balance has a December portion; an output
  // accreditation's balance carries neither.
  decemberTotal: Joi.number(),
  decemberAvailable: Joi.number()
})

/**
 * A ledger records the best view of an actor it holds, so neither the name nor
 * the email is promised.
 */
const actorSchema = Joi.object({
  id: Joi.string().required(),
  name: Joi.string(),
  email: Joi.string()
})

/**
 * `creditTotal` is the total the summary log itself states, not the amount the
 * balance moved. A submission moves the balance by the difference between its
 * total and the previous submission's.
 */
const summaryLogSchema = Joi.object({
  id: Joi.string().required(),
  creditTotal: Joi.number().required()
})

/**
 * `prnNumber` is the number the note was issued under, and reads the same on
 * every event of that note, its creation included. It is null until the ledger has issued the note, even where the
 * note already holds the number it will be issued under. A deleted note was
 * never issued, so its number is always null.
 *
 * `tonnage` is the tonnage of the note itself, not the amount the balance
 * moved. Accepting or rejecting a note moves neither total.
 */
const prnSchema = Joi.object({
  id: Joi.string().required(),
  prnNumber: Joi.string().allow(null).required(),
  tonnage: Joi.number().required()
})

const wasteBalanceNameSchema = Joi.string().valid(
  ...Object.values(WASTE_BALANCE_NAME)
)

/**
 * `tonnage` is the amount moved from one waste balance to the other. The totals do not
 * move.
 */
const transferSchema = Joi.object({
  kind: kindSchema(
    'WasteBalanceTransferKind',
    Object.values(WASTE_BALANCE_TRANSFER_KIND)
  ),
  tonnage: Joi.number().required(),
  from: wasteBalanceNameSchema.required(),
  to: wasteBalanceNameSchema.required()
})

/**
 * What every event states, whichever thing it concerns. The ledger and the
 * `number` together address an event.
 */
const commonEventKeys = {
  number: Joi.number().integer().min(1).required(),
  createdAt: Joi.date().required(),
  createdBy: actorSchema.required(),
  balance: Joi.object({
    opening: balanceSchema.required(),
    closing: balanceSchema.required()
  }).required()
}

const summaryLogEventSchema = Joi.object({
  ...commonEventKeys,
  kind: kindSchema('SummaryLogLedgerEventKind', [
    LEDGER_EVENT_KIND.SUMMARY_LOG_SUBMITTED
  ]),
  summaryLog: summaryLogSchema.required()
}).label('SummaryLogLedgerEvent')

/**
 * Each kind that concerns a note is named here rather than taken from the
 * store's set of kinds, so a kind added to the ledger reaches no reader until
 * someone states which shape it takes.
 */
const prnEventSchema = Joi.object({
  ...commonEventKeys,
  kind: kindSchema('PrnLedgerEventKind', [
    LEDGER_EVENT_KIND.PRN_CREATED,
    LEDGER_EVENT_KIND.PRN_ISSUED,
    LEDGER_EVENT_KIND.PRN_CREATION_CANCELLED,
    LEDGER_EVENT_KIND.PRN_CANCELLED_AFTER_ISSUE,
    LEDGER_EVENT_KIND.PRN_ACCEPTED,
    LEDGER_EVENT_KIND.PRN_REJECTED
  ]),
  prn: prnSchema.required()
}).label('PrnLedgerEvent')

const transferEventSchema = Joi.object({
  ...commonEventKeys,
  kind: kindSchema('WasteBalanceTransferLedgerEventKind', [
    LEDGER_EVENT_KIND.WASTE_BALANCE_TRANSFERRED
  ]),
  transfer: transferSchema.required()
}).label('WasteBalanceTransferLedgerEvent')

/** An event is one of three whole shapes, and `kind` decides which. */
export const ledgerEventSchema = Joi.alternatives().try(
  summaryLogEventSchema,
  prnEventSchema,
  transferEventSchema
)

/**
 * The width of a waste balance ledger read, enforced at the wire. The path
 * names the ledger, so only its events are served.
 *
 * Mirrors the events of `LedgerResource` in
 * `src/waste-balances/application/read-ledger.js` — keep the two in sync; this
 * schema is the runtime gate, those typedefs are the check-time gate.
 *
 * Swagger 2.0 has no union, so `/swagger` describes an event as the first
 * shape and carries the others under the `x-alternatives` extension, which a
 * standard reader ignores. The generated document understates the contract.
 */
export const naturalKeyLedgerResponseSchema = Joi.object({
  events: Joi.array().items(ledgerEventSchema).label('LedgerEvents').required()
}).label('LedgerResponse')
