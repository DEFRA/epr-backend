import Joi from 'joi'

import { accreditationRelationshipSchema } from '#organisation-read-model/index.js'
import {
  WASTE_BALANCE_NAME,
  WASTE_BALANCE_TRANSFER_KIND
} from '#waste-balances/repository/ledger-schema.js'

export const WASTE_BALANCE_TRANSFERS_TYPE = 'wasteBalanceTransfers'

/**
 * The attributes the server sets: what the kind moves, and when. A client may
 * send them but never set them, so the handler refuses them.
 */
export const SERVER_SET_ATTRIBUTES = Object.freeze([
  'from',
  'to',
  'transferredAt'
])

const kind = Joi.string()
  .valid(...Object.values(WASTE_BALANCE_TRANSFER_KIND))
  .label('WasteBalanceTransferKind')

const wasteBalanceName = Joi.string()
  .valid(...Object.values(WASTE_BALANCE_NAME))
  .label('WasteBalanceName')

/** Members JSON:API lets any request document carry, which the server ignores. */
const optionalDocumentMembers = { meta: Joi.object(), jsonapi: Joi.object() }

/**
 * The JSON:API document asking for a transfer: the kind, and the tonnage the
 * operator was shown, which must be what the kind moves.
 */
export const createTransferDocumentSchema = Joi.object({
  ...optionalDocumentMembers,
  data: Joi.object({
    type: Joi.string().required(),
    id: Joi.any(),
    meta: Joi.object(),
    attributes: Joi.object({
      kind: kind.required(),
      tonnage: Joi.number().positive().required(),
      ...Object.fromEntries(
        SERVER_SET_ATTRIBUTES.map((name) => [name, Joi.any()])
      )
    })
      .label('CreateWasteBalanceTransferAttributes')
      .required()
  })
    .label('CreateWasteBalanceTransferResource')
    .required()
}).label('CreateWasteBalanceTransferDocument')

/**
 * The version of the waste balance the transfer is based on: the balance's
 * strong ETag, which is the number of its ledger's latest event.
 */
export const ifMatchHeadersSchema = Joi.object({
  'if-match': Joi.string()
    .pattern(/^"\d+"$/)
    .required()
}).unknown()

const selfLink = Joi.object({ self: Joi.string().required() })

/** The transfer as committed. */
export const transferDocumentSchema = Joi.object({
  data: Joi.object({
    type: Joi.string()
      .valid(WASTE_BALANCE_TRANSFERS_TYPE)
      .required()
      .label('WasteBalanceTransferType'),
    id: Joi.string().required(),
    attributes: Joi.object({
      kind: kind.required(),
      tonnage: Joi.number().required(),
      from: wasteBalanceName.required(),
      to: wasteBalanceName.required(),
      transferredAt: Joi.string().isoDate().required()
    })
      .required()
      .label('WasteBalanceTransferAttributes'),
    relationships: Joi.object({
      accreditation: accreditationRelationshipSchema.required()
    })
      .required()
      .label('WasteBalanceTransferRelationships'),
    links: selfLink.required().label('WasteBalanceTransferLinks')
  })
    .required()
    .label('WasteBalanceTransfer'),
  links: selfLink.required().label('WasteBalanceTransferDocumentLinks')
}).label('WasteBalanceTransferDocument')
