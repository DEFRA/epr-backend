import Joi from 'joi'

import { counterpartCopy } from './write.schema.js'
import {
  applyMetaSchema,
  pairOutcome,
  problem
} from './ors-id-changes.schema.js'
import { RESOURCE_TYPE } from './resource.js'

const selfLink = Joi.object({ self: Joi.string().required() }).label('SelfLink')

const person = Joi.object({
  id: Joi.string().required(),
  email: Joi.string().required(),
  name: Joi.string()
}).label('Person')

/** What every application holds, whatever its status. */
const applicationSent = {
  requestId: Joi.string().required(),
  moves: Joi.array()
    .items(
      Joi.object({
        copy: counterpartCopy.required(),
        from: Joi.string().required(),
        to: Joi.string().allow(null).required(),
        picked: Joi.string()
      }).label('ApplicationMove')
    )
    .required(),
  appliedBy: person.required(),
  appliedAt: Joi.string().isoDate().required()
}

/** What applying its registration's changes did to a site. */
const application = Joi.alternatives().try(
  Joi.object({
    ...applicationSent,
    status: Joi.valid('pending').label('PendingApplicationStatus').required()
  }).label('PendingApplication'),
  Joi.object({
    ...applicationSent,
    status: Joi.valid('applied').label('AppliedApplicationStatus').required(),
    pairs: Joi.array().items(pairOutcome).required()
  }).label('AppliedApplication'),
  Joi.object({
    ...applicationSent,
    status: Joi.valid('refused').label('RefusedApplicationStatus').required(),
    problems: Joi.array().items(problem).required()
  }).label('RefusedApplication')
)

/**
 * A site's record as a JSON:API resource object: a person's decision, what
 * applying did, or both. `counterpart` keeps the order the decision was
 * recorded in.
 */
const decisionResource = Joi.object({
  type: Joi.valid(RESOURCE_TYPE).label('DecisionResourceType').required(),
  id: Joi.string().required(),
  links: selfLink.required(),
  attributes: Joi.object({
    organisationNumber: Joi.string().required(),
    registrationNumber: Joi.string().required(),
    orsId: Joi.string().required(),
    counterpart: Joi.array().items(counterpartCopy).allow(null),
    reason: Joi.string().allow(''),
    decidedBy: person,
    decidedAt: Joi.string().isoDate(),
    application,
    earlierApplications: Joi.array()
      .items(application)
      .label('EarlierApplications')
  })
    .and('counterpart', 'reason', 'decidedBy', 'decidedAt')
    .or('decidedBy', 'application')
    .label('DecisionAttributes')
    .required()
}).label('DecisionResource')

/** The document that holds one decision. */
export const decisionResponseSchema = Joi.object({
  data: decisionResource.required(),
  links: selfLink.required()
}).label('DecisionDocument')

/** The document that holds every decision, by registration number then ORS ID. */
export const decisionsResponseSchema = Joi.object({
  data: Joi.array()
    .items(decisionResource)
    .label('DecisionResources')
    .required(),
  links: selfLink.required()
}).label('DecisionsDocument')

/**
 * The document that holds the records an apply has just written, by ORS ID,
 * with the registration service's answer, which is not kept.
 */
export const appliedResponseSchema = Joi.object({
  data: Joi.array()
    .items(decisionResource)
    .label('DecisionResources')
    .required(),
  meta: applyMetaSchema.required()
}).label('AppliedDocument')
