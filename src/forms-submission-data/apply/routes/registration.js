import { registrationAndAccreditationHandler } from '#forms-submission-data/apply/handler.js'
import {
  formSubmissionDocumentation,
  registrationAndAccreditationPayload
} from '#forms-submission-data/apply/payload.js'
import { registrationFactory } from '#forms-submission-data/apply/collections/factories/index.js'
import { StatusCodes } from 'http-status-codes'
import { noAuth } from '#openapi/index.js'

const registrationPath = '/v1/apply/registration'

/**
 * Apply: Registration
 * Stores registration data an activity/site/material combinations against an orgId and referenceNumber.
 */
const registration = {
  method: 'POST',
  path: registrationPath,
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
    'registration',
    registrationPath,
    registrationFactory
  )
}

export { registration, registrationPath }
