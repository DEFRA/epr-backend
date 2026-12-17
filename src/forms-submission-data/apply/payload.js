import Boom from '@hapi/boom'
import Joi from 'joi'
import { StatusCodes } from 'http-status-codes'
import {
  LOGGING_EVENT_ACTIONS,
  LOGGING_EVENT_CATEGORIES,
  ORG_ID_START_NUMBER
} from '#common/enums/index.js'
import {
  extractAnswers,
  extractOrgId,
  extractReferenceNumber
} from './extract-answers.js'
import { logger as globalLogger } from '#common/helpers/logging/logger.js'

/**
 * The shape of a Defra Forms submission, for the OpenAPI document only: the
 * apply routes validate it with a function.
 */
export const formSubmissionDocumentation = Joi.object({
  meta: Joi.object({
    definition: Joi.object({
      name: Joi.string(),
      pages: Joi.array()
        .items(
          Joi.object({
            components: Joi.array().items(Joi.object()).label('FormComponents')
          })
            .label('FormPage')
            .unknown()
        )
        .label('FormPages')
    })
      .label('FormDefinition')
      .unknown()
  })
    .label('FormSubmissionMeta')
    .unknown(),
  data: Joi.object({ main: Joi.object().unknown().label('FormMain') })
    .label('FormSubmissionData')
    .unknown()
})
  .unknown()
  .label('FormSubmission')

export function registrationAndAccreditationPayload(data, _options) {
  if (!data || typeof data !== 'object') {
    throw Boom.badRequest('Invalid payload')
  }

  const answers = extractAnswers(data)
  const orgId = extractOrgId(answers)
  const referenceNumber = extractReferenceNumber(answers)

  if (!orgId) {
    throw Boom.badData('Could not extract orgId from answers')
  }

  if (orgId < ORG_ID_START_NUMBER) {
    globalLogger.warn({
      message: `orgId: ${orgId}, referenceNumber: ${referenceNumber} - Organisation ID must be at least ${ORG_ID_START_NUMBER}`,
      event: {
        category: LOGGING_EVENT_CATEGORIES.SERVER,
        action: LOGGING_EVENT_ACTIONS.RESPONSE_FAILURE
      },
      http: {
        response: {
          status_code: StatusCodes.UNPROCESSABLE_ENTITY
        }
      }
    })
    throw Boom.badData(
      `Organisation ID must be at least ${ORG_ID_START_NUMBER}`
    )
  }

  if (!referenceNumber) {
    throw Boom.badData('Could not extract referenceNumber from answers')
  }

  return { answers, orgId, rawSubmissionData: data, referenceNumber }
}
