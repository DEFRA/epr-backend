import Joi from 'joi'

import { optionalDocumentMembers, readOnly } from '#common/json-api/refusals.js'
import { overseasSiteKey } from '#common/validation/overseas-site-key.js'

/** The attributes the server sets when it records who flagged and when. */
export const FLAGGER_ATTRIBUTES = ['flaggedBy', 'flaggedAt']

/** The JSON:API document that creates a flag. */
export const createDocumentSchema = Joi.object({
  ...optionalDocumentMembers,
  data: Joi.object({
    type: Joi.string().required(),
    id: Joi.any(),
    meta: Joi.object(),
    attributes: Joi.object({
      ...overseasSiteKey,
      note: Joi.string().trim().min(1).required(),
      ...readOnly(FLAGGER_ATTRIBUTES)
    }).required()
  }).required()
})
