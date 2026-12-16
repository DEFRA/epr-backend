import { randomUUID } from 'node:crypto'
import Boom from '@hapi/boom'
import { StatusCodes } from 'http-status-codes'

import {
  staleSubmissionConflict,
  supersedeIfStale
} from '#summary-logs/application/supersede-if-stale.js'
import { extractUser } from '#adapters/sqs-command-executor/sqs-command-executor.js'
import { SCOPES } from '#common/helpers/auth/constants.js'
import { getAuthConfig } from '#common/helpers/auth/get-auth-config.js'
import { respondWithJsonApiFailures } from '#common/helpers/json-api.js'
import {
  calculateExpiresAt,
  NO_PRIOR_SUBMISSION,
  SUMMARY_LOG_STATUS
} from '#summary-logs/domain/status.js'
import { SUMMARY_LOG_META_FIELDS } from '#summary-logs/domain/meta-fields.js'
import { summaryLogKeyOf } from '#summary-logs/domain/numbers.js'
import { toSummaryLogFileId, toSummaryLogId } from '#summary-logs/domain/ids.js'
import { toAccreditationNumber } from '#domain/organisations/numbers.js'
import { templateForRegistration } from '#summary-logs/domain/template-for-registration.js'
import { checkSummaryLogUploadEligibility } from '#summary-logs/domain/upload-eligibility.js'
import { latestOpenYear } from '#common/helpers/dates/latest-open-year.js'
import { accreditationForYear } from '#organisation-read-model/index.js'
import { toSummaryLogResponse } from '#routes/v1/organisations/registrations/summary-logs/summary-log-response.js'
import { assertSummaryLogUploadsOpen } from '#routes/v1/organisations/registrations/summary-logs/upload-window/uploads-closed.js'
import { auditSummaryLogSubmit } from '#summary-logs/auditing/summary-logs.js'
import { buildSummaryLogHandlerDeps } from '#summary-logs/application/summary-log-handler-deps.js'
import {
  submitSummaryLogCommand,
  validateSummaryLogCommand
} from '#summary-logs/application/summary-log-commands.js'
import {
  summaryLogContentParamsSchema,
  summaryLogContentPayloadSchema
} from './post.schema.js'

/** @import { HapiRequest, HapiResponseToolkit } from '#common/hapi-types.js' */
/** @import { Registration } from '#domain/organisations/registration.js' */
/** @import { OrganisationNumber, RequiredNumbers } from '#domain/organisations/numbers.js' */
/** @import { Year } from '#common/helpers/dates/year.js' */
/** @import { ParsedSummaryLog } from '#summary-logs/domain/extractor/port.js' */
/** @import { SummaryLogId } from '#summary-logs/domain/ids.js' */
/** @import { SummaryLog } from '#summary-logs/domain/model.js' */
/** @import { SummaryLogVersion } from '#summary-logs/repository/port.js' */
/** @import { CommandHandler } from '#server/queue-consumer/consumer.js' */
/** @import { SubmitCommandPayload, SummaryLogHandlerDeps, ValidateCommandPayload } from '#summary-logs/application/summary-log-commands.js' */
/** @import { SummaryLogHandlerSources } from '#summary-logs/application/summary-log-handler-deps.js' */
/** @import { SystemLogsRepository } from '#system-logs/index.js' */
/** @import { SummaryLogContentPayload } from './post.schema.js' */

const MAX_PAYLOAD_BYTES = 100 * 1024 * 1024

const COVER_SHEET = 'Cover'
const FIRST_DATA_ROW = 2

/**
 * A workbook's metadata sits on the cover sheet and each table on a sheet of
 * its own, so the locations issues are reported against follow that layout.
 *
 * @param {SummaryLogContentPayload} payload
 * @param {ReturnType<typeof templateForRegistration>} template
 * @returns {ParsedSummaryLog}
 */
const toParsedSummaryLog = ({ meta, data }, template) => ({
  meta: Object.fromEntries(
    Object.entries({ ...meta, ...template }).map(([key, value], index) => [
      key,
      { value, location: { sheet: COVER_SHEET, row: index + 1, column: 'B' } }
    ])
  ),
  data: Object.fromEntries(
    Object.entries(data).map(([table, { headers, rows }]) => [
      table,
      {
        location: { sheet: table, row: 1, column: 'A' },
        headers,
        rows: rows.map((values, index) => ({
          rowNumber: index + FIRST_DATA_ROW,
          values
        }))
      }
    ])
  )
})

/**
 * Runs a consumer command handler in-process, and returns what it wrote. On a
 * thrown error the handler's own failure step marks the document, as the
 * queue consumer would.
 *
 * @template Result
 * @param {CommandHandler<Result>} handler
 * @param {ValidateCommandPayload | SubmitCommandPayload} payload
 * @param {SummaryLogHandlerDeps} deps
 * @returns {Promise<Result>}
 */
const runCommand = async (handler, payload, deps) => {
  try {
    return await handler.execute(payload, deps)
  } catch (error) {
    await handler.onFailure(payload, deps)
    throw Boom.boomify(error, {
      statusCode: StatusCodes.INTERNAL_SERVER_ERROR
    })
  }
}

/**
 * Every answer after the insert names the document, so a caller can find what
 * its failed request left behind.
 *
 * @param {Error} error
 * @param {string} summaryLogId
 */
const naming = (error, summaryLogId) => {
  const boom = Boom.boomify(error)
  boom.output.payload.summaryLogId = summaryLogId
  return boom
}

/**
 * @typedef {HapiRequest<SummaryLogContentPayload> & SummaryLogHandlerSources & {
 *   params: { organisationId: string, registrationId: string, year: Year },
 *   systemLogsRepository: SystemLogsRepository
 * }} SubmitRequest
 */

/**
 * The numbers a summary log for the year is stored with: the registration's,
 * and its accreditation's for the year as the organisation read model holds
 * it. Refuses a year the upload route would refuse, including one whose
 * uploads have closed.
 *
 * @param {SubmitRequest} request
 * @param {OrganisationNumber} organisationNumber
 * @param {Registration} storedRegistration
 * @param {Year} year
 * @returns {Promise<RequiredNumbers>}
 */
const numbersForYear = async (
  { organisationReadRepository },
  organisationNumber,
  { registrationNumber },
  year
) => {
  if (!registrationNumber) {
    throw new Error(
      'Cannot store summary logs without their numbers: the registration has no registration number'
    )
  }
  const organisation =
    await organisationReadRepository.findByOrganisationNumberInAllYears(
      organisationNumber
    )
  const registration = organisation?.registrations[registrationNumber]
  if (!registration) {
    throw Boom.notFound('Registration not found')
  }
  const eligibility = checkSummaryLogUploadEligibility({
    registration,
    year,
    latestOpenYear: latestOpenYear()
  })
  if (!eligibility.eligible) {
    throw Boom.badData(eligibility.reason)
  }
  const accreditationNumber =
    accreditationForYear(registration, year)?.accreditationNumber ?? null
  assertSummaryLogUploadsOpen({ year, accreditationNumber })
  return { organisationNumber, registrationNumber, accreditationNumber }
}

/**
 * Inserts the document an upload's completion would, validating against the
 * registration's latest submission.
 *
 * @param {SubmitRequest} request
 * @param {SummaryLogId} summaryLogId
 * @param {Year} year
 * @param {RequiredNumbers} numbers
 * @returns {Promise<number>} The version written
 */
const insertValidatingLog = async (request, summaryLogId, year, numbers) => {
  const { summaryLogsRepository } = request

  /** @type {SummaryLog} */
  const summaryLog = {
    status: SUMMARY_LOG_STATUS.VALIDATING,
    expiresAt: calculateExpiresAt(SUMMARY_LOG_STATUS.VALIDATING),
    createdAt: new Date().toISOString(),
    file: { id: toSummaryLogFileId(randomUUID()), name: 'summary-log.json' },
    year,
    ...numbers
  }
  const latestSubmitted = await summaryLogsRepository.findLatestSubmitted(
    summaryLogKeyOf(summaryLog)
  )
  return summaryLogsRepository.insert(summaryLogId, {
    ...summaryLog,
    validatedAgainstSummaryLogId: latestSubmitted?.id ?? NO_PRIOR_SUBMISSION
  })
}

/**
 * Submits a validated document as the submit route would, then runs the
 * consumer's submit step.
 *
 * @param {SubmitRequest} request
 * @param {Omit<SubmitCommandPayload, 'version'>} submitPayload
 * @param {SummaryLogHandlerDeps} deps
 * @returns {Promise<SummaryLogVersion>} The submitted document
 */
const submitValidatedLog = async (request, submitPayload, deps) => {
  const { summaryLogsRepository } = request
  const { summaryLogId } = submitPayload

  const transition =
    await summaryLogsRepository.transitionToSubmittingExclusive(summaryLogId)
  if (!transition.success) {
    throw Boom.conflict('Another submission is in progress. Please try again.')
  }

  const { reason } = await supersedeIfStale({
    summaryLogsRepository,
    organisationReadRepository: deps.organisationReadRepository,
    ledgerRepository: deps.ledgerRepository,
    logger: deps.logger,
    summaryLog: transition.summaryLog,
    summaryLogId,
    version: transition.version
  })
  if (reason) {
    throw staleSubmissionConflict(reason)
  }

  const { organisationNumber, registrationNumber, accreditationNumber } =
    summaryLogKeyOf(transition.summaryLog)
  await auditSummaryLogSubmit(request, {
    summaryLogId,
    organisationNumber,
    registrationNumber,
    accreditationNumber
  })

  return runCommand(
    submitSummaryLogCommand,
    { ...submitPayload, version: transition.version },
    deps
  )
}

export const devSummaryLogsSubmitPath =
  '/v1/dev/organisations/{organisationId}/registrations/{registrationId}/summary-logs/{year}'

/**
 * The template a payload's own meta picks: an ACCREDITATION_NUMBER means
 * accredited, its absence means registered-only — mirroring how a real
 * summary log declares its own template, independent of the route's params.
 *
 * @param {SummaryLogContentPayload} payload
 * @param {Registration} registration
 * @param {Year} year
 * @returns {ReturnType<typeof templateForRegistration>}
 */
const templateFor = (payload, registration, year) =>
  templateForRegistration(
    {
      ...registration,
      accreditation: payload.meta[SUMMARY_LOG_META_FIELDS.ACCREDITATION_NUMBER]
        ? {
            accreditationNumber: toAccreditationNumber(
              String(payload.meta[SUMMARY_LOG_META_FIELDS.ACCREDITATION_NUMBER])
            )
          }
        : null
    },
    year
  )

export const devSummaryLogsSubmit = {
  method: 'POST',
  path: devSummaryLogsSubmitPath,
  options: {
    auth: getAuthConfig([SCOPES.organisationWrite]),
    tags: ['api'],
    ext: { onPreResponse: { method: respondWithJsonApiFailures } },
    payload: { maxBytes: MAX_PAYLOAD_BYTES },
    validate: {
      params: summaryLogContentParamsSchema,
      payload: summaryLogContentPayloadSchema
    }
  },
  /**
   * @param {SubmitRequest} request
   * @param {HapiResponseToolkit} h
   */
  handler: async (request, h) => {
    const { organisationAdministrationRepository, payload, logger } = request
    const { organisationId, registrationId, year } = request.params
    const user = extractUser(request)
    const summaryLogId = toSummaryLogId(randomUUID())

    const registration =
      await organisationAdministrationRepository.findRegistrationById(
        organisationId,
        registrationId
      )
    const { organisationNumber } =
      await organisationAdministrationRepository.findById(organisationId)
    const numbers = await numbersForYear(
      request,
      organisationNumber,
      registration,
      year
    )
    const parsed = toParsedSummaryLog(
      payload,
      templateFor(payload, registration, year)
    )

    const insertedVersion = await insertValidatingLog(
      request,
      summaryLogId,
      year,
      numbers
    )

    const deps = {
      logger,
      ...buildSummaryLogHandlerDeps(request),
      summaryLogExtractor: { extract: async () => parsed }
    }

    try {
      const validated = await runCommand(
        validateSummaryLogCommand,
        { summaryLogId, version: insertedVersion },
        deps
      )
      if (validated.summaryLog.status !== SUMMARY_LOG_STATUS.VALIDATED) {
        return h
          .response({
            summaryLogId,
            ...toSummaryLogResponse(validated.summaryLog)
          })
          .code(StatusCodes.UNPROCESSABLE_ENTITY)
      }

      const submitted = await submitValidatedLog(
        request,
        { summaryLogId, user },
        deps
      )
      return h
        .response({
          summaryLogId,
          ...toSummaryLogResponse(submitted.summaryLog)
        })
        .code(StatusCodes.OK)
    } catch (error) {
      throw naming(error, summaryLogId)
    }
  }
}
