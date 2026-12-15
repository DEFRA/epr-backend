import {
  formSubmissionDocumentation,
  registrationAndAccreditationPayload
} from '#forms-submission-data/apply/payload.js'
import { registrationAndAccreditationHandler } from '#forms-submission-data/apply/handler.js'
import { accreditationFactory } from '#forms-submission-data/apply/collections/factories/index.js'
import { StatusCodes } from 'http-status-codes'
import { noAuth } from '#openapi/index.js'

export const accreditationPath = '/v1/apply/accreditation'

/**
 * Apply: Accreditation
 * Stores accreditation data an activity/site/material combinations against an orgId and referenceNumber.
 */
export const accreditation = {
  method: 'POST',
  path: accreditationPath,
  options: {
    auth: false,
    tags: ['api'],
    plugins: {
      'hapi-swagger': {
        security: noAuth,
        responses: {
          [StatusCodes.CREATED]: { description: 'Stored, no content' }
        },
        validate: { payload: formSubmissionDocumentation }
      }
    },
    validate: {
      payload: registrationAndAccreditationPayload
    }
  },
  handler: registrationAndAccreditationHandler(
    'accreditation',
    accreditationPath,
    accreditationFactory
  )
}
