import Joi from 'joi'

import { isoDateString } from './iso-date-schema.js'

export const orsIdKey = Joi.string().pattern(/^\d{3}$/)

const accreditedOverseasSiteSchema = Joi.alternatives().try(
  Joi.object({
    status: Joi.string()
      .valid('pending')
      .label('PendingOverseasSiteStatus')
      .required()
  }).label('PendingOverseasSite'),
  Joi.object({
    approvedOn: isoDateString().required(),
    status: Joi.string()
      .valid('approved')
      .label('ApprovedOverseasSiteStatus')
      .required()
  }).label('ApprovedOverseasSite')
)

export const accreditedOverseasSitesSchema = Joi.object().pattern(
  orsIdKey,
  accreditedOverseasSiteSchema
)
