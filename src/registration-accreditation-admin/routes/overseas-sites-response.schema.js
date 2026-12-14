import Joi from 'joi'

import { orsIdKey } from '#common/validation/overseas-site-schema.js'

const site = {
  name: Joi.string().allow(null).required(),
  country: Joi.string().allow(null).required(),
  address: Joi.object({
    line1: Joi.string().required(),
    line2: Joi.string().allow(null).optional(),
    townOrCity: Joi.string().required(),
    stateOrRegion: Joi.string().allow(null).optional(),
    postcode: Joi.string().allow(null).optional()
  })
    .allow(null)
    .required(),
  coordinates: Joi.string().allow(null).required()
}

/** A registration's overseas sites by ORS ID, without approval dates. */
export const registrationOverseasSitesResponseSchema = Joi.object()
  .pattern(orsIdKey, Joi.object(site))
  .label('RegistrationOverseasSites')

/** An accreditation's overseas sites by ORS ID, with approval dates. */
export const accreditationOverseasSitesResponseSchema = Joi.object()
  .pattern(
    orsIdKey,
    Joi.object({ ...site, validFrom: Joi.date().allow(null).required() })
  )
  .label('AccreditationOverseasSites')
