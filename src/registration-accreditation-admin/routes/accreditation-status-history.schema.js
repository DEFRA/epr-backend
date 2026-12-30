import Joi from 'joi'
import { ACCREDITATION_STATUS } from '#domain/organisations/model.js'
import { isoDateString } from '#common/validation/iso-date-schema.js'
import { onlyStatus } from './only-status.schema.js'

/**
 * Discriminated union over the explicit from/to status pair: each supported
 * transition declares its own arm with the parameters it requires, so the
 * endpoint only accepts transitions that have been built. The handler still
 * checks the accreditation really is in fromStatus and that the transition
 * is in the domain map.
 */
const approvedToSuspendedSchema = Joi.object({
  fromStatus: onlyStatus(ACCREDITATION_STATUS.APPROVED),
  toStatus: onlyStatus(ACCREDITATION_STATUS.SUSPENDED)
}).label('AccreditationApprovedToSuspended')

const suspendedToApprovedSchema = Joi.object({
  fromStatus: onlyStatus(ACCREDITATION_STATUS.SUSPENDED),
  toStatus: onlyStatus(ACCREDITATION_STATUS.APPROVED)
}).label('AccreditationSuspendedToApproved')

// Cancellation is only reachable from suspended (PAE-1622): a direct
// approved -> cancelled arm is deliberately absent — suspend first (PAE-1624,
// ADR 0042). The registration-cancellation cascade is the sole exception.
const suspendedToCancelledSchema = Joi.object({
  fromStatus: onlyStatus(ACCREDITATION_STATUS.SUSPENDED),
  toStatus: onlyStatus(ACCREDITATION_STATUS.CANCELLED)
}).label('AccreditationSuspendedToCancelled')

// Reinstatement after a cancellation is overturned on appeal (PAE-1785),
// effective on the day it is actioned — not retrospective.
const cancelledToApprovedSchema = Joi.object({
  fromStatus: onlyStatus(ACCREDITATION_STATUS.CANCELLED),
  toStatus: onlyStatus(ACCREDITATION_STATUS.APPROVED)
}).label('AccreditationCancelledToApproved')

// Granting issues the accreditation number and sets the validity window from
// the supplied validFrom and validTo dates (PAE-1814). Both are required: the
// persistence schema demands them on an approved accreditation, so the grant
// supplies them rather than relying on whatever was already stored.
const createdToApprovedSchema = Joi.object({
  fromStatus: onlyStatus(ACCREDITATION_STATUS.CREATED),
  toStatus: onlyStatus(ACCREDITATION_STATUS.APPROVED),
  validFrom: isoDateString().required(),
  validTo: isoDateString().required(),
  accreditationNumber: Joi.string().trim().min(1).required()
}).label('AccreditationCreatedToApproved')

// Refusing a non-compliant application (PAE-1618): the operator stays
// registered-only, so no number or validity dates are involved.
const createdToRejectedSchema = Joi.object({
  fromStatus: onlyStatus(ACCREDITATION_STATUS.CREATED),
  toStatus: onlyStatus(ACCREDITATION_STATUS.REJECTED)
}).label('AccreditationCreatedToRejected')

// Reopening a rejected application for rework (PAE-1623).
const rejectedToCreatedSchema = Joi.object({
  fromStatus: onlyStatus(ACCREDITATION_STATUS.REJECTED),
  toStatus: onlyStatus(ACCREDITATION_STATUS.CREATED)
}).label('AccreditationRejectedToCreated')

export const accreditationStatusHistoryPayloadSchema = Joi.alternatives()
  .try(
    approvedToSuspendedSchema,
    suspendedToApprovedSchema,
    suspendedToCancelledSchema,
    cancelledToApprovedSchema,
    createdToApprovedSchema,
    createdToRejectedSchema,
    rejectedToCreatedSchema
  )
  .required()
