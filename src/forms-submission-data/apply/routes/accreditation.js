import {
  formSubmissionDocumentation,
  registrationAndAccreditationPayload
} from '#forms-submission-data/apply/payload.js'
import { registrationAndAccreditationHandler } from '#forms-submission-data/apply/handler.js'
import { accreditationFactory } from '#forms-submission-data/apply/collections/factories/index.js'
import { noAuth } from '#openapi/index.js'
import { storedWithNoContentResponse } from '#common/helpers/documented-responses.js'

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
        responses: storedWithNoContentResponse,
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
