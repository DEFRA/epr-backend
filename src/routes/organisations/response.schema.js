import Joi from 'joi'
import {
  REGULATOR,
  REPROCESSING_TYPE,
  WASTE_PROCESSING_TYPE
} from '#domain/organisations/model.js'
import { materialSchema } from '#common/validation/material-schema.js'
import { openYearSchema } from '#common/validation/year-schema.js'
import { tonnageBandSchema } from '#common/validation/tonnage-band-schema.js'
import { isoDateString } from '#common/validation/iso-date-schema.js'
import { isoDateTimeString } from '#common/validation/iso-date-time-schema.js'
import {
  accreditedOverseasSitesSchema,
  orsIdKey
} from '#common/validation/overseas-site-schema.js'
import {
  ACCREDITATION_STATUSES,
  ORGANISATION_STATUSES,
  REGISTRATION_STATUSES,
  STANDING
} from '#organisation-read-model/index.js'

/*
 * Routes validate responses with `stripUnknown`, so these schemas also decide
 * what is served. The first alternative that matches wins, so where one shape
 * extends another the larger comes first.
 */

const regulatorSchema = Joi.object({
  code: Joi.string()
    .valid(...Object.values(REGULATOR))
    .required()
}).required()

/**
 * hapi-swagger ignores the label on the value of a pattern, so the value goes
 * in an alternative, which it does name by label.
 *
 * @param {Joi.Schema} schema
 */
const namedPatternValue = (schema) => Joi.alternatives(schema)

const yearKey = Joi.string().pattern(/^\d{4}$/)

const isoDate = isoDateString()

const isoDateTime = isoDateTimeString()

const overseasSiteViewSchema = Joi.object({
  address: Joi.object({
    country: Joi.string().required(),
    line1: Joi.string().required(),
    line2: Joi.string(),
    postcode: Joi.string(),
    stateOrRegion: Joi.string(),
    townOrCity: Joi.string().required()
  })
    .label('OverseasSiteAddress')
    .required(),
  coordinates: Joi.string(),
  name: Joi.string().required(),
  validFrom: isoDateTime
}).label('OverseasSiteView')

const overseasSitesViewSchema = Joi.object()
  .pattern(orsIdKey, namedPatternValue(overseasSiteViewSchema))
  .required()

const accreditedOverseasSitesViewSchema =
  accreditedOverseasSitesSchema.required()

/**
 * @param {readonly string[]} statuses
 * @param {string} name
 */
const statusTimelineSchema = (statuses, name) =>
  Joi.array()
    .items(
      Joi.object({
        at: isoDateTime.required().description('When the change takes effect.'),
        status: Joi.string()
          .valid(...statuses)
          .label(`${name}StatusValue`)
          .required()
      }).label(`${name}StatusChange`)
    )
    .description(
      'Every status change, oldest first. Changes that share a time are in the order they were recorded.'
    )
    .label(`${name}StatusTimeline`)
    .required()

/**
 * @param {readonly string[]} statuses
 * @param {string} name
 */
const statusSchema = (statuses, name) =>
  Joi.object({
    current: Joi.string()
      .valid(...statuses)
      .label(`${name}StatusValue`)
      .required(),
    lastUpdatedAt: isoDateTime
      .required()
      .description('When the last change in the timeline was recorded.'),
    timeline: statusTimelineSchema(statuses, name)
  })
    .label(`${name}Status`)
    .required()

const accreditationCommon = {
  accreditationNumber: Joi.string().required(),
  prnIssuance: Joi.object({
    tonnageBand: tonnageBandSchema.required()
  }).required(),
  status: statusSchema(ACCREDITATION_STATUSES, 'Accreditation')
}

const reprocessorAccreditationSchema = Joi.object(accreditationCommon).label(
  'ReprocessorAccreditation'
)

const exporterAccreditationSchema = Joi.object({
  ...accreditationCommon,
  overseasSites: accreditedOverseasSitesViewSchema
}).label('ExporterAccreditation')

/**
 * @param {Joi.Schema} schema
 */
const keyedByYear = (schema) => Joi.object().pattern(yearKey, schema).required()

const ukAddressSchema = Joi.alternatives().try(
  Joi.object({
    county: Joi.string(),
    fullAddress: Joi.string(),
    line1: Joi.string().required(),
    line2: Joi.string(),
    postcode: Joi.string().required(),
    town: Joi.string()
  }).label('UkAddress'),
  Joi.object({ fullAddress: Joi.string().required() }).label('UkFullAddress')
)

const standingByDateSchema = keyedByYear(
  Joi.object().pattern(
    isoDate,
    Joi.object({
      standing: Joi.string()
        .valid(...Object.values(STANDING))
        .required()
    })
  )
).description(
  'By year, the date each standing starts. A standing holds until the next date, or the end of the year.'
)

const registrationCommon = {
  material: materialSchema.required(),
  standingByDate: standingByDateSchema,
  status: statusSchema(REGISTRATION_STATUSES, 'Registration'),
  submittedToRegulator: regulatorSchema
}

const registrationViewSchema = Joi.alternatives().try(
  Joi.object({
    accreditations: keyedByYear(
      namedPatternValue(reprocessorAccreditationSchema)
    ),
    ...registrationCommon,
    reprocessingType: Joi.string()
      .valid(...Object.values(REPROCESSING_TYPE))
      .required(),
    site: Joi.object({
      address: ukAddressSchema.required()
    }).required(),
    wasteProcessingType: Joi.string()
      .valid(WASTE_PROCESSING_TYPE.REPROCESSOR)
      .label('ReprocessorWasteProcessingType')
      .required()
  }).label('ReprocessorRegistration'),
  Joi.object({
    accreditations: keyedByYear(namedPatternValue(exporterAccreditationSchema)),
    ...registrationCommon,
    overseasSites: overseasSitesViewSchema,
    wasteProcessingType: Joi.string()
      .valid(WASTE_PROCESSING_TYPE.EXPORTER)
      .label('ExporterWasteProcessingType')
      .required()
  }).label('ExporterRegistration')
)

const registrationsViewSchema = Joi.object()
  .pattern(Joi.string(), registrationViewSchema)
  .required()

export const linkedDefraOrganisationViewSchema = Joi.object({
  defraOrganisation: Joi.object({
    id: Joi.string().required(),
    name: Joi.string().required()
  }).required(),
  linkedAt: isoDateTime.required(),
  linkedBy: Joi.object({ email: Joi.string().required() }).required()
}).label('LinkedDefraOrganisationView')

export const organisationViewSchema = Joi.object({
  displayName: Joi.string().required(),
  linkedDefraOrganisation: linkedDefraOrganisationViewSchema,
  name: Joi.string().required(),
  organisationNumber: Joi.string().required(),
  registrations: registrationsViewSchema,
  status: Joi.object({
    current: Joi.string()
      .valid(...ORGANISATION_STATUSES)
      .required()
  }).required(),
  submittedToRegulator: regulatorSchema
}).label('OrganisationView')

export const organisationListResponseSchema = Joi.object({
  items: Joi.array().items(organisationViewSchema).required(),
  page: Joi.number().required(),
  pageSize: Joi.number().required(),
  totalItems: Joi.number().required(),
  totalPages: Joi.number().required()
}).label('OrganisationListResponse')

export const organisationYearsResponseSchema = Joi.object({
  years: Joi.array().items(openYearSchema()).unique().required()
}).label('OrganisationYearsResponse')
