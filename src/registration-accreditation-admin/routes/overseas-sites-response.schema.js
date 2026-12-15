import Joi from 'joi'

import { orsIdKey } from '#common/validation/overseas-site-schema.js'
import { overseasSiteAddressSchema } from '#overseas-sites/index.js'

// The examples name each map's key in the OpenAPI document; the two must differ
const registrationOrsIdKey = orsIdKey.example('registrationOrsId')
const accreditationOrsIdKey = orsIdKey.example('accreditationOrsId')

const site = {
  name: Joi.string().allow(null).required(),
  country: Joi.string().allow(null).required(),
  address: overseasSiteAddressSchema
    .label('RegistrationOverseasSiteAddress')
    .allow(null)
    .required(),
  coordinates: Joi.string().allow(null).required()
}

/** A registration's overseas sites by ORS ID, without approval dates. */
export const registrationOverseasSitesResponseSchema = Joi.object()
  .pattern(
    registrationOrsIdKey,
    Joi.object(site).label('RegistrationOverseasSite')
  )
  .label('RegistrationOverseasSites')

/** An accreditation's overseas sites by ORS ID, with approval dates. */
export const accreditationOverseasSitesResponseSchema = Joi.object()
  .pattern(
    accreditationOrsIdKey,
    Joi.object({
      ...site,
      validFrom: Joi.date().allow(null).required()
    }).label('AccreditationOverseasSite')
  )
  .label('AccreditationOverseasSites')
