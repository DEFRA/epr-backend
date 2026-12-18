import Joi from 'joi'
import { StatusCodes } from 'http-status-codes'

import {
  LOGGING_EVENT_ACTIONS,
  LOGGING_EVENT_CATEGORIES
} from '#common/enums/index.js'
import { SCOPES } from '#common/helpers/auth/constants.js'
import {
  jsonApiFailure,
  noQuerySchema,
  respondWithJsonApiErrors,
  validatedByJoi
} from '#common/helpers/json-api.js'
import { yearSchema } from '#common/validation/year-schema.js'
import {
  findOrganisationAndRegistrationReadModels,
  registrationParams
} from '#routes/organisations/natural-keys.js'
import {
  incompleteLoadsCsv,
  incompleteLoadsOf,
  incompleteLoadsTableOf
} from '../application/records.js'
import { incompleteLoadsStreamOf } from '../application/status.js'
import { INCOMPLETE_LOADS_STATUS } from '../index.js'
import { recordsPath, refuseInvalidRequest } from './resource.js'

/**
 * @import { RouteOptionsValidate } from '@hapi/hapi'
 * @import { HapiRequest, HapiResponseToolkit } from '#common/hapi-types.js'
 * @import { Year } from '#common/helpers/dates/year.js'
 * @import { JsonApiError } from '#common/helpers/json-api.js'
 * @import { RegistrationParams } from '#routes/organisations/natural-keys.js'
 * @import { SummaryLogRowStatesRepository } from '#waste-records/repository/port.js'
 * @import { IncompleteLoadsStatus } from '../index.js'
 */

/**
 * Why there are no records to serve, by the check's status.
 *
 * @type {Readonly<Record<
 *   Exclude<IncompleteLoadsStatus, typeof INCOMPLETE_LOADS_STATUS.AVAILABLE>,
 *   Omit<JsonApiError, 'status'>
 * >>}
 */
const REFUSALS = Object.freeze({
  [INCOMPLETE_LOADS_STATUS.NOT_AN_EXPORTER]: {
    code: 'not-an-exporter',
    title: "The registration is a reprocessor's, which has no loads to link"
  },
  [INCOMPLETE_LOADS_STATUS.NOT_LINKABLE]: {
    code: 'not-linkable',
    title: "No later year's summary log can link to the year's loads"
  },
  [INCOMPLETE_LOADS_STATUS.NO_ACCREDITATION]: {
    code: 'no-accreditation',
    title: 'The registration held no accreditation in the year'
  },
  [INCOMPLETE_LOADS_STATUS.NO_SUBMITTED_SUMMARY_LOG]: {
    code: 'no-submitted-summary-log',
    title: 'The stream has no submitted summary log'
  },
  [INCOMPLETE_LOADS_STATUS.NO_INCOMPLETE_LOADS]: {
    code: 'no-incomplete-loads',
    title:
      "No load of the stream's latest submitted log that the next year can link to is incomplete"
  }
})

/**
 * @template T
 * @param {T[]} items
 * @returns {items is [T, ...T[]]}
 */
const isNonEmpty = (items) => items.length > 0

/** @param {boolean} accredited */
const recordsAt = (accredited) => ({
  method: 'GET',
  path: recordsPath(accredited),
  options: {
    auth: { scope: [SCOPES.organisationRead] },
    tags: ['api'],
    ext: { onPreResponse: { method: respondWithJsonApiErrors } },
    /** @type {RouteOptionsValidate} */
    validate: validatedByJoi(
      {
        params: Joi.object({
          ...registrationParams,
          year: yearSchema().required()
        }),
        query: noQuerySchema
      },
      refuseInvalidRequest
    ),
    plugins: {
      'hapi-swagger': {
        produces: ['text/csv'],
        responses: {
          [StatusCodes.OK]: {
            description: 'CSV of incomplete loads for the year'
          }
        }
      }
    }
  },
  /**
   * @param {HapiRequest & {
   *   params: RegistrationParams & { year: Year },
   *   summaryLogRowStatesRepository: SummaryLogRowStatesRepository
   * }} request
   * @param {HapiResponseToolkit} h
   */
  handler: async (request, h) => {
    const { registration } =
      await findOrganisationAndRegistrationReadModels(request)
    const resolved = await incompleteLoadsStreamOf(request, {
      ...request.params,
      accredited,
      registration
    })
    if ('status' in resolved) {
      throw jsonApiFailure(StatusCodes.NOT_FOUND, [REFUSALS[resolved.status]])
    }
    const { stream } = resolved
    const loads = await incompleteLoadsOf(request, stream)
    if (!isNonEmpty(loads)) {
      throw jsonApiFailure(StatusCodes.NOT_FOUND, [
        REFUSALS[INCOMPLETE_LOADS_STATUS.NO_INCOMPLETE_LOADS]
      ])
    }
    const { ledgerId, summaryLog } = stream
    const table = await incompleteLoadsTableOf(request, { ...stream, loads })

    request.logger.info({
      message: `Incomplete loads downloaded: organisationNumber=${ledgerId.organisationNumber}, registrationNumber=${ledgerId.registrationNumber}, accreditationNumber=${ledgerId.accreditationNumber ?? 'none'}, year=${ledgerId.year}, summaryLogId=${summaryLog.summaryLogId}`,
      event: {
        category: LOGGING_EVENT_CATEGORIES.SERVER,
        action: LOGGING_EVENT_ACTIONS.REQUEST_SUCCESS,
        reference: summaryLog.summaryLogId
      }
    })

    const name = ledgerId.accreditationNumber ?? ledgerId.registrationNumber
    return h
      .response(await incompleteLoadsCsv(table))
      .type('text/csv; charset=utf-8')
      .header(
        'Content-Disposition',
        `attachment; filename="${name}-${ledgerId.year}-incomplete-loads.csv"`
      )
  }
})

export const incompleteLoadsRecords = [recordsAt(false), recordsAt(true)]
