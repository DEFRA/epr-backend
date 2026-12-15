import { StatusCodes } from 'http-status-codes'

import Boom from '@hapi/boom'
import { auditReportDelete } from '#reports/application/audit.js'
import { fetchReportBySubmissionNumber } from '#reports/application/report-service.js'
import { REPORT_STATUS } from '#reports/domain/report-status.js'
import { SCOPES } from '#common/helpers/auth/constants.js'
import { getAuthConfig } from '#common/helpers/auth/get-auth-config.js'
import { extractChangedBy } from './shared.js'
import { noContentResponse } from '#common/helpers/documented-responses.js'

export const reportsDelete = {
  method: 'DELETE',
  options: {
    auth: getAuthConfig([SCOPES.organisationWrite]),
    tags: ['api'],
    plugins: {
      'hapi-swagger': {
        responses: noContentResponse
      }
    }
  },
  /**
   * @param {HapiRequest & {
   *   params: PeriodWithSubmissionPathParams,
   *   reportsRepository: ReportsRepository,
   *   systemLogsRepository: SystemLogsRepository
   * }} request
   * @param {HapiResponseToolkit} h
   */
  handler: async (request, h) => {
    const { reportsRepository, params } = request
    const {
      organisationNumber,
      registrationNumber,
      cadence,
      year,
      period,
      submissionNumber
    } = params

    const report = await fetchReportBySubmissionNumber(
      reportsRepository,
      params,
      year,
      cadence,
      period,
      submissionNumber
    )

    if (!report) {
      throw Boom.notFound(
        `No report found for ${cadence} period ${period} of ${year}`
      )
    }

    if (report.status.currentStatus === REPORT_STATUS.SUBMITTED) {
      throw Boom.conflict(
        `Cannot delete a submitted report for ${cadence} period ${period} of ${year}`
      )
    }

    const previous = await reportsRepository.findReportById(report.id)

    await reportsRepository.deleteReport({
      organisationNumber,
      registrationNumber,
      year,
      cadence,
      period,
      submissionNumber: report.submissionNumber,
      changedBy: extractChangedBy(request.auth.credentials)
    })

    await auditReportDelete(request, {
      organisationNumber,
      registrationNumber,
      accreditationNumber: previous.accreditationNumber,
      year,
      cadence,
      period,
      submissionNumber: previous.submissionNumber,
      reportId: report.id,
      previous
    })

    return h.response().code(StatusCodes.NO_CONTENT)
  }
}

/**
 * @import { ReportsRepository } from '#reports/repository/port.js'
 * @import { HapiRequest, HapiResponseToolkit } from '#common/hapi-types.js'
 * @import { SystemLogsRepository } from '#system-logs/index.js'
 * @import { PeriodWithSubmissionPathParams } from './shared.js'
 */
