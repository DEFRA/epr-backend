import { safeAudit } from '#root/auditing/helpers.js'
import Boom from '@hapi/boom'
import Joi from 'joi'
import { logResponseViolation } from '#common/helpers/log-response-violation.js'
import { StatusCodes } from 'http-status-codes'
import {
  AUDIT_EVENT_ACTIONS,
  AUDIT_EVENT_CATEGORIES,
  LOGGING_EVENT_ACTIONS,
  LOGGING_EVENT_CATEGORIES
} from '#common/enums/index.js'
import {
  ORGANISATION_SUBMISSION_REGULATOR_CONFIRMATION_EMAIL_TEMPLATE_ID,
  ORGANISATION_SUBMISSION_USER_CONFIRMATION_EMAIL_TEMPLATE_ID
} from '#forms-submission-data/apply/gov-notify.js'
import {
  extractAnswers,
  extractEmail,
  extractOrgName,
  getRegulatorEmail
} from '#forms-submission-data/apply/extract-answers.js'
import { organisationFactory } from '#forms-submission-data/apply/collections/factories/index.js'
import { sendEmail } from '#common/helpers/notify.js'
import { noAuth } from '#openapi/index.js'
import { formSubmissionDocumentation } from '#forms-submission-data/apply/payload.js'

export const organisationPath = '/v1/apply/organisation'

/**
 * @typedef {{answers: object, email: string, orgName: string, rawSubmissionData: object, regulatorEmail: string}} OrganisationPayload
 */

async function getNextOrgId(db) {
  const result = await db
    .collection('counters')
    .findOneAndUpdate(
      { _id: 'orgId' },
      { $inc: { seq: 1 } },
      { returnDocument: 'after' }
    )

  if (result?.seq === undefined) {
    throw new Error('Failed to generate orgId: counter returned invalid result')
  }

  return result.seq
}

async function sendConfirmationEmails(email, regulatorEmail, context) {
  await sendEmail(
    ORGANISATION_SUBMISSION_USER_CONFIRMATION_EMAIL_TEMPLATE_ID,
    email,
    context
  )

  await sendEmail(
    ORGANISATION_SUBMISSION_REGULATOR_CONFIRMATION_EMAIL_TEMPLATE_ID,
    regulatorEmail,
    context
  )
}

const organisationApplyResponseSchema = Joi.object({
  orgId: Joi.number().required(),
  orgName: Joi.string().required(),
  referenceNumber: Joi.string().required()
}).label('OrganisationApplied')

/**
 * Apply: Organisation
 * Stores organisation data.
 */
export const organisation = {
  method: 'POST',
  path: organisationPath,
  options: {
    auth: false,
    tags: ['api'],
    plugins: {
      'hapi-swagger': {
        security: noAuth,
        validate: { payload: formSubmissionDocumentation }
      }
    },
    response: {
      status: { [StatusCodes.OK]: organisationApplyResponseSchema },
      failAction: logResponseViolation
    },
    validate: {
      payload: (data, _options) => {
        if (!data || typeof data !== 'object') {
          throw Boom.badRequest('Invalid payload')
        }

        const answers = extractAnswers(data)
        const email = extractEmail(answers)
        const orgName = extractOrgName(answers)
        const regulatorEmail = getRegulatorEmail(data)

        if (!regulatorEmail) {
          throw Boom.badData('Could not get regulator name from data')
        }

        if (!email) {
          throw Boom.badData('Could not extract email from answers')
        }

        if (!orgName) {
          throw Boom.badData('Could not extract organisation name from answers')
        }

        return {
          answers,
          email,
          orgName,
          rawSubmissionData: data,
          regulatorEmail
        }
      }
    }
  },
  /**
   * @param {import('#common/hapi-types.js').HapiRequest<OrganisationPayload>} request
   */
  handler: async ({ db, payload, logger }, h) => {
    const collection = db.collection('organisation')
    const { answers, email, orgName, rawSubmissionData, regulatorEmail } =
      payload

    try {
      const orgId = await getNextOrgId(db)

      const { insertedId } = await collection.insertOne(
        organisationFactory({
          orgId,
          orgName,
          email,
          nations: null,
          answers,
          rawSubmissionData
        })
      )

      const referenceNumber = insertedId.toString()

      safeAudit({
        event: {
          category: AUDIT_EVENT_CATEGORIES.DB,
          action: AUDIT_EVENT_ACTIONS.DB_INSERT
        },
        context: {
          orgId,
          orgName,
          referenceNumber
        }
      })

      logger.info({
        message: `Stored organisation data for orgId: ${orgId} and referenceNumber: ${referenceNumber}`,
        event: {
          category: LOGGING_EVENT_CATEGORIES.SERVER,
          action: LOGGING_EVENT_ACTIONS.REQUEST_SUCCESS
        }
      })

      await sendConfirmationEmails(email, regulatorEmail, {
        orgId,
        orgName,
        referenceNumber
      })

      return h.response({
        orgId,
        orgName,
        referenceNumber
      })
    } catch (error) {
      const message = `Failure on ${organisationPath}`

      logger.error({
        err: error,
        message,
        event: {
          category: LOGGING_EVENT_CATEGORIES.SERVER,
          action: LOGGING_EVENT_ACTIONS.RESPONSE_FAILURE
        },
        http: {
          response: {
            status_code: StatusCodes.INTERNAL_SERVER_ERROR
          }
        }
      })

      throw Boom.badImplementation(message)
    }
  }
}
