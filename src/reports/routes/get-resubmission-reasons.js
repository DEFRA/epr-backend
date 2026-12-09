import Boom from '@hapi/boom'
import { StatusCodes } from 'http-status-codes'

import { SCOPES } from '#common/helpers/auth/constants.js'
import { getAuthConfig } from '#common/helpers/auth/get-auth-config.js'
import { fetchReportBySubmissionNumber } from '#reports/application/report-service.js'
import { resubmissionReasonsFor } from '#reports/application/resubmission-reasons.js'
import { isResubmissionRequired } from '#reports/domain/resubmission.js'

/**
 * Why a report requires resubmission and which of its reported fields have
 * changed since it was submitted.
 */
export const reportsGetResubmissionReasons = {
  method: 'GET',
  options: {
    auth: getAuthConfig([SCOPES.adminRead]),
    tags: ['api', 'admin']
  },
  /**
   * @param {ReportRequest & {
   *   reportsRepository: ReportsRepository,
   *   summaryLogsRepository: SummaryLogsRepository,
   *   summaryLogRowStatesRepository: SummaryLogRowStatesRepository
   * }} request
   * @param {HapiResponseToolkit} h
   */
  handler: async (request, h) => {
    const {
      reportsRepository,
      summaryLogsRepository,
      summaryLogRowStatesRepository,
      params
    } = request
    const { organisationNumber, registrationNumber, year, cadence, period } =
      params
    const { registration, accreditation } = request.app

    const report = await fetchReportBySubmissionNumber(
      reportsRepository,
      params,
      year,
      cadence,
      period,
      params.submissionNumber
    )

    if (!report || !isResubmissionRequired(report.resubmissionRequired)) {
      throw Boom.notFound('Report does not require resubmission')
    }

    return h
      .response(
        await resubmissionReasonsFor({
          report: /** @type {FlaggedReport} */ (report),
          period: { year, cadence, period },
          reportRegistration: { registration, accreditation },
          ledgerId: {
            organisationNumber,
            registrationNumber,
            accreditationNumber: accreditation?.accreditationNumber ?? null,
            year
          },
          summaryLogsRepository,
          summaryLogRowStatesRepository
        })
      )
      .code(StatusCodes.OK)
  }
}

/**
 * @import { HapiResponseToolkit } from '#common/hapi-types.js'
 * @import { Report, ReportResubmissionRequired, ReportsRepository } from '#reports/repository/port.js'
 * @import { SummaryLogsRepository } from '#summary-logs/repository/port.js'
 * @import { SummaryLogRowStatesRepository } from '#waste-records/repository/port.js'
 * @import { ReportRequest } from './shared.js'
 *
 * @typedef {Report & { resubmissionRequired: ReportResubmissionRequired }} FlaggedReport
 */
