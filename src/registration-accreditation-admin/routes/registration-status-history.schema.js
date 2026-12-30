import Joi from 'joi'
import { REGISTRATION_STATUS } from '#domain/organisations/model.js'
import { isoDateString } from '#common/validation/iso-date-schema.js'
import { onlyStatus } from './only-status.schema.js'

/**
 * Discriminated union over the explicit from/to status pair: each supported
 * transition declares its own arm with the parameters it requires, so the
 * endpoint only accepts transitions that have been built. The handler still
 * checks the registration really is in fromStatus and that the transition is
 * in the domain map.
 */

// Granting issues the registration number and sets validFrom (PAE-1814).
// Required: the persistence schema demands it on an approved registration, so
// the grant supplies it rather than relying on whatever was already stored.
// Registrations do not expire (PAE-1904), so there is no validTo to supply.
const createdToApprovedSchema = Joi.object({
  fromStatus: onlyStatus(REGISTRATION_STATUS.CREATED),
  toStatus: onlyStatus(REGISTRATION_STATUS.APPROVED),
  validFrom: isoDateString().required(),
  registrationNumber: Joi.string().trim().min(1).required()
}).label('RegistrationCreatedToApproved')

// Refusing a non-compliant application (PAE-1609): the operator is not
// registered for the site/material — no number or validity dates involved.
const createdToRejectedSchema = Joi.object({
  fromStatus: onlyStatus(REGISTRATION_STATUS.CREATED),
  toStatus: onlyStatus(REGISTRATION_STATUS.REJECTED)
}).label('RegistrationCreatedToRejected')

// Reopening a rejected application for rework (PAE-1614).
const rejectedToCreatedSchema = Joi.object({
  fromStatus: onlyStatus(REGISTRATION_STATUS.REJECTED),
  toStatus: onlyStatus(REGISTRATION_STATUS.CREATED)
}).label('RegistrationRejectedToCreated')

// Registrations cancel directly from approved (PAE-1615): there is no
// suspended state (PAE-1705). The repository cascade force-cancels the
// linked live accreditation in the same replace.
const approvedToCancelledSchema = Joi.object({
  fromStatus: onlyStatus(REGISTRATION_STATUS.APPROVED),
  toStatus: onlyStatus(REGISTRATION_STATUS.CANCELLED)
}).label('RegistrationApprovedToCancelled')

// Reinstatement after a cancellation is overturned on appeal (PAE-1616),
// effective on the day it is actioned — not retrospective. The
// cascade-cancelled accreditation is NOT auto-reinstated.
const cancelledToApprovedSchema = Joi.object({
  fromStatus: onlyStatus(REGISTRATION_STATUS.CANCELLED),
  toStatus: onlyStatus(REGISTRATION_STATUS.APPROVED)
}).label('RegistrationCancelledToApproved')

export const registrationStatusHistoryPayloadSchema = Joi.alternatives()
  .try(
    createdToApprovedSchema,
    createdToRejectedSchema,
    rejectedToCreatedSchema,
    approvedToCancelledSchema,
    cancelledToApprovedSchema
  )
  .required()
