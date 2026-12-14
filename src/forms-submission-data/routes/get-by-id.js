import Joi from 'joi'
import { logResponseViolation } from '#common/helpers/log-response-violation.js'
import { StatusCodes } from 'http-status-codes'
import { SCOPES } from '#common/helpers/auth/constants.js'

/** @import { HapiRequest } from '#common/hapi-types.js' */
/** @import { FormSubmissionsRepository } from '#forms-submission-data/repository/port.js' */

const submissionSchema = Joi.object({
  id: Joi.string().required(),
  orgId: Joi.number(),
  referenceNumber: Joi.string(),
  rawSubmissionData: Joi.object().unknown()
}).unknown()

const formSubmissionsResponseSchema = Joi.object({
  organisation: submissionSchema.allow(null).required(),
  registrations: Joi.array().items(submissionSchema).required(),
  accreditations: Joi.array().items(submissionSchema).required()
}).label('FormSubmissions')

export const formSubmissionsDataGet = {
  method: 'GET',
  path: '/v1/form-submissions/{documentId}',
  options: {
    auth: {
      scope: [SCOPES.adminRead]
    },
    tags: ['api', 'admin'],
    response: {
      status: { [StatusCodes.OK]: formSubmissionsResponseSchema },
      failAction: logResponseViolation
    }
  },
  /**
   * @param {HapiRequest & {
   *   formSubmissionsRepository: FormSubmissionsRepository,
   *   params: { documentId: string }
   * }} request
   * @param {Object} h - Hapi response toolkit
   */
  handler: async ({ formSubmissionsRepository, params }, h) => {
    const documentId = params.documentId

    const organisation =
      await formSubmissionsRepository.findOrganisationById(documentId)

    const [registrations, accreditations] = organisation
      ? await Promise.all([
          formSubmissionsRepository.findRegistrationsBySystemReference(
            organisation.id
          ),
          formSubmissionsRepository.findAccreditationsBySystemReference(
            organisation.id
          )
        ])
      : await Promise.all([
          formSubmissionsRepository
            .findRegistrationById(documentId)
            .then((reg) => (reg ? [reg] : [])),
          formSubmissionsRepository
            .findAccreditationById(documentId)
            .then((acc) => (acc ? [acc] : []))
        ])

    const data = {
      organisation,
      registrations,
      accreditations
    }

    const statusCode =
      organisation || registrations.length || accreditations.length
        ? StatusCodes.OK
        : StatusCodes.NOT_FOUND

    return h.response(data).code(statusCode)
  }
}
