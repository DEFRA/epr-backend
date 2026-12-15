import assert from 'node:assert/strict'
import { toYear } from '#common/helpers/dates/year.js'
import Boom from '@hapi/boom'
import { StatusCodes } from 'http-status-codes'

import { SUMMARY_LOG_STATUS } from '#summary-logs/domain/status.js'
import { SUMMARY_LOG_SUB_CATEGORY } from '#system-logs/index.js'
import { summaryLogFactory } from '#summary-logs/test-support.js'
import { createAndSubmitReport } from '#reports/test-support.js'
import { setupAuthContext } from '#vite/helpers/setup-auth-mocking.js'

import { asRegulator } from '#test/inject-auth.js'
import {
  asOperator,
  createReprocessorReceivedRowValues,
  getWasteBalance,
  ledgerIdOf,
  REPROCESSOR_RECEIVED_HEADERS,
  setupWasteBalanceIntegrationEnvironment
} from '#routes/v1/organisations/registrations/summary-logs/integration-test-helpers.js'

import { devSummaryLogsSubmitPath } from './post.js'
import { toSummaryLogId } from '#summary-logs/domain/ids.js'
import {
  toAccreditationNumber,
  toRegistrationNumber
} from '#domain/organisations/numbers.js'
import { keepTheClockIn2026 } from '#routes/v1/organisations/registrations/summary-logs/clock-test-helpers.js'

const ACCREDITED_YEAR = toYear(2026)

const DEV_ENDPOINTS_ON = { featureFlags: { devEndpoints: true } }

const META = {
  REGISTRATION_NUMBER: 'REG123',
  MATERIAL: 'Paper_and_board',
  ACCREDITATION_NUMBER: 'ACC-123'
}

const { ACCREDITATION_NUMBER: _accreditationNumber, ...REGISTERED_ONLY_META } =
  META

/** @typedef {Awaited<ReturnType<typeof createEnvironment>>} Environment */
/** @import { Registration as ReadRegistration } from '#organisation-read-model/index.js' */

// Cell values are the parsed forms, not a sheet's: a row id is a string and a
// date is a calendar date.
const DATE_RECEIVED = '2026-01-15'

/** @param {Parameters<typeof createReprocessorReceivedRowValues>[0][]} rows */
const payloadWithReceived = (rows) => ({
  meta: META,
  data: {
    RECEIVED_LOADS_FOR_REPROCESSING: {
      headers: REPROCESSOR_RECEIVED_HEADERS,
      rows: rows.map((row) =>
        createReprocessorReceivedRowValues({
          dateReceived: DATE_RECEIVED,
          ...row
        })
      )
    }
  }
})

/**
 * @param {string} organisationId
 * @param {string} registrationId
 * @param {number} year
 */
const submitUrl = (organisationId, registrationId, year) =>
  `/v1/dev/organisations/${organisationId}/registrations/${registrationId}/summary-logs/${year}`

const createEnvironment = () =>
  setupWasteBalanceIntegrationEnvironment({
    processingType: 'reprocessor',
    reprocessingType: 'input',
    config: DEV_ENDPOINTS_ON
  })

/**
 * @param {Environment} env
 * @param {object} payload
 * @param {{year?: number}} [scope]
 */
const submit = (env, payload, { year = ACCREDITED_YEAR } = {}) =>
  env.server.inject({
    method: 'POST',
    url: submitUrl(env.organisationId, env.registrationId, year),
    payload,
    ...asOperator()
  })

describe(`${devSummaryLogsSubmitPath} route`, () => {
  keepTheClockIn2026()

  setupAuthContext()

  it('submits a valid summary log and answers with the submitted document and its loads', async () => {
    const env = await createEnvironment()

    const response = await submit(
      env,
      payloadWithReceived([
        { rowId: '1001', tonnageReceived: 100 },
        {
          rowId: '1002',
          tonnageReceived: 200,
          dateReceived: '2026-01-16'
        }
      ])
    )

    expect(response.statusCode).toBe(StatusCodes.OK)
    const body = JSON.parse(response.payload)
    expect(body).toMatchObject({
      summaryLogId: expect.any(String),
      status: SUMMARY_LOG_STATUS.SUBMITTED,
      processingType: 'REPROCESSOR_INPUT',
      loads: expect.objectContaining({
        added: expect.objectContaining({
          valid: { count: 2, rowIds: ['1001', '1002'] }
        })
      }),
      loadsByReportingPeriod: expect.any(Object)
    })

    await env.server.laggingStores.settled()
    const stored = await env.summaryLogsRepository.findById(body.summaryLogId)
    expect(stored?.summaryLog.status).toBe(SUMMARY_LOG_STATUS.SUBMITTED)

    const balance = await getWasteBalance(env)
    expect(balance.amount).toBe(300)

    const { systemLogs } = await env.server.app.systemLogsRepository.find({
      subCategory: SUMMARY_LOG_SUB_CATEGORY,
      limit: 10
    })
    expect(systemLogs).toMatchObject([
      {
        event: { action: 'submit' },
        context: {
          summaryLogId: body.summaryLogId,
          organisationNumber: env.organisationNumber,
          registrationNumber: env.registrationNumber,
          accreditationNumber: env.accreditationNumber
        }
      }
    ])
  })

  it('gives the uploaded file an id of its own, apart from the document id', async () => {
    const env = await createEnvironment()

    const response = await submit(
      env,
      payloadWithReceived([{ rowId: '1001', tonnageReceived: 100 }])
    )

    const body = JSON.parse(response.payload)
    const stored = await storedAfterReplication(env, body.summaryLogId)
    expect(stored?.file?.id).toEqual(expect.any(String))
    expect(stored?.file?.id).not.toBe(body.summaryLogId)
  })

  it('answers with the invalid document and its issues when the content fails validation', async () => {
    const env = await createEnvironment()

    const response = await submit(
      env,
      payloadWithReceived([{ rowId: '1001', tonnageReceived: -5 }])
    )

    expect(response.statusCode).toBe(StatusCodes.UNPROCESSABLE_ENTITY)
    const body = JSON.parse(response.payload)
    expect(body).toMatchObject({
      summaryLogId: expect.any(String),
      status: SUMMARY_LOG_STATUS.INVALID,
      validation: expect.objectContaining({
        counts: expect.objectContaining({ fatal: expect.any(Number) })
      })
    })
    expect(body.validation.counts.total).toBeGreaterThan(0)

    const balance = await env.wasteBalanceService.currentBalance(
      ledgerIdOf(env)
    )
    expect(balance?.amount ?? 0).toBe(0)
  })

  it('refuses 2025, which has no templates, as the upload route would, storing nothing', async () => {
    const env = await createEnvironment()
    const insert = vi.spyOn(env.summaryLogsRepository, 'insert')
    const { organisationReadRepository } = env
    const findByOrganisationNumberInAllYears =
      organisationReadRepository.findByOrganisationNumberInAllYears
    vi.spyOn(
      organisationReadRepository,
      'findByOrganisationNumberInAllYears'
    ).mockImplementation(async (...args) => {
      const organisation = await findByOrganisationNumberInAllYears(...args)
      for (const registration of Object.values(
        organisation?.registrations ?? {}
      )) {
        registration.status = {
          ...registration.status,
          timeline: [{ status: 'approved', at: '2025-01-01T00:00:00.000Z' }]
        }
      }
      return organisation
    })

    const response = await submit(
      env,
      payloadWithReceived([{ rowId: '1001', tonnageReceived: 100 }]),
      { year: 2025 }
    )

    expect(response.statusCode).toBe(StatusCodes.UNPROCESSABLE_ENTITY)
    expect(JSON.parse(response.payload).message).toBe(
      'There are no summary log templates for 2025'
    )
    expect(insert).not.toHaveBeenCalled()
  })

  describe('around the correction deadline', () => {
    afterEach(() => {
      vi.useRealTimers()
    })

    /** @param {string} requestedAt */
    const requestOn = (requestedAt) => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(new Date(requestedAt))
    }

    it('seeds an accredited 2026 log on its last correction day', async () => {
      const env = await createEnvironment()
      requestOn('2027-02-27T23:59:59.999Z')

      const response = await submit(
        env,
        payloadWithReceived([{ rowId: '1001', tonnageReceived: 100 }])
      )

      expect(response.statusCode).toBe(StatusCodes.OK)
    })

    it('refuses to seed an accredited 2026 log the day after its last correction day with 409 summary-log-uploads-closed, storing nothing', async () => {
      const env = await createEnvironment()
      const insert = vi.spyOn(env.summaryLogsRepository, 'insert')
      requestOn('2027-02-28T00:00:00.000Z')

      const response = await submit(
        env,
        payloadWithReceived([{ rowId: '1001', tonnageReceived: 100 }])
      )

      expect(response.statusCode).toBe(StatusCodes.CONFLICT)
      expect(JSON.parse(response.payload)).toEqual({
        errors: [
          {
            status: '409',
            code: 'summary-log-uploads-closed',
            title: 'Summary log uploads for this year have closed',
            meta: { reason: 'deadlinePassed', period: { to: '2027-02-27' } }
          }
        ]
      })
      expect(insert).not.toHaveBeenCalled()
    })
  })

  it('answers not found when the read model has no such registration', async () => {
    const env = await createEnvironment()
    vi.spyOn(
      env.organisationReadRepository,
      'findByOrganisationNumberInAllYears'
    ).mockResolvedValue(null)

    const response = await submit(
      env,
      payloadWithReceived([{ rowId: '1001', tonnageReceived: 100 }])
    )

    expect(response.statusCode).toBe(StatusCodes.NOT_FOUND)
  })

  it('stores the year given in the URL, resolves the accreditation from the payload, and stores the numbers', async () => {
    const env = await createEnvironment()

    const response = await submit(
      env,
      payloadWithReceived([{ rowId: '1001', tonnageReceived: 100 }]),
      { year: ACCREDITED_YEAR }
    )

    expect(response.statusCode).toBe(StatusCodes.OK)
    const body = JSON.parse(response.payload)
    const stored = await storedAfterReplication(env, body.summaryLogId)
    expect(stored?.year).toBe(ACCREDITED_YEAR)
    const { organisationNumber } =
      await env.organisationAdministrationRepository.findById(
        env.organisationId
      )
    expect(stored).toMatchObject({
      organisationNumber,
      registrationNumber: 'REG123',
      accreditationNumber: 'ACC-123'
    })
  })

  it('uses the registered-only template when the payload carries no ACCREDITATION_NUMBER, but still stamps the registration accreditation', async () => {
    const env = await createEnvironment()

    const response = await env.server.inject({
      method: 'POST',
      url: submitUrl(env.organisationId, env.registrationId, ACCREDITED_YEAR),
      payload: {
        meta: REGISTERED_ONLY_META,
        data: {
          RECEIVED_LOADS_FOR_REPROCESSING: {
            headers: REPROCESSOR_RECEIVED_HEADERS,
            rows: [
              createReprocessorReceivedRowValues({
                rowId: '1001',
                tonnageReceived: 100,
                dateReceived: DATE_RECEIVED
              })
            ]
          }
        }
      },
      ...asOperator()
    })

    // The registration's accreditation covers the whole of ACCREDITED_YEAR,
    // so there was no day in it a registered-only upload could have been
    // for — validateProcessingType reports that mismatch, and the
    // registered-only template uses a different table shape from the
    // fixture above besides, so this always lands on invalid. The
    // assertions below are only about which template and accreditation
    // were resolved.
    expect(response.statusCode).toBe(StatusCodes.UNPROCESSABLE_ENTITY)
    const body = JSON.parse(response.payload)
    expect(body.processingType).toBe('REPROCESSOR_REGISTERED_ONLY')
    const stored = await storedAfterReplication(env, body.summaryLogId)
    expect(stored?.accreditationNumber).toBe('ACC-123')
  })

  it('stores a registration with no accreditation as registered-only', async () => {
    const env = await setupWasteBalanceIntegrationEnvironment({
      processingType: 'reprocessor',
      reprocessingType: 'input',
      accredited: false,
      config: DEV_ENDPOINTS_ON
    })

    const response = await env.server.inject({
      method: 'POST',
      url: submitUrl(env.organisationId, env.registrationId, ACCREDITED_YEAR),
      payload: {
        meta: REGISTERED_ONLY_META,
        data: {
          RECEIVED_LOADS_FOR_REPROCESSING: {
            headers: REPROCESSOR_RECEIVED_HEADERS,
            rows: [
              createReprocessorReceivedRowValues({
                rowId: '1001',
                tonnageReceived: 100,
                dateReceived: DATE_RECEIVED
              })
            ]
          }
        }
      },
      ...asOperator()
    })

    const body = JSON.parse(response.payload)
    const stored = await storedAfterReplication(env, body.summaryLogId)
    expect(stored?.accreditationNumber).toBeNull()
  })

  it('refuses a summary log, storing nothing, when the registrationNumber is missing', async () => {
    const env = await createEnvironment()
    const { organisationAdministrationRepository } = env
    const insert = vi.spyOn(env.summaryLogsRepository, 'insert')
    const findRegistrationById =
      organisationAdministrationRepository.findRegistrationById
    vi.spyOn(
      organisationAdministrationRepository,
      'findRegistrationById'
    ).mockImplementation(async (...args) => {
      const registration = /** @type {{ registrationNumber?: string }} */ (
        await findRegistrationById(...args)
      )
      delete registration.registrationNumber
      return /** @type {*} */ (registration)
    })

    const response = await submit(
      env,
      payloadWithReceived([{ rowId: '1001', tonnageReceived: 100 }])
    )

    expect(response.statusCode).toBe(StatusCodes.INTERNAL_SERVER_ERROR)
    expect(insert).not.toHaveBeenCalled()
  })

  /**
   * Serves the organisation as the read model would with the registration's
   * accreditations for each year replaced, as when they are held outside
   * this service.
   *
   * @param {Environment} env
   * @param {(registration: ReadRegistration) => ReadRegistration['accreditations']} accreditationsOf
   */
  const withReadModelAccreditations = (env, accreditationsOf) => {
    const { organisationReadRepository } = env
    const findByOrganisationNumberInAllYears =
      organisationReadRepository.findByOrganisationNumberInAllYears
    vi.spyOn(
      organisationReadRepository,
      'findByOrganisationNumberInAllYears'
    ).mockImplementation(async (...args) => {
      const organisation = await findByOrganisationNumberInAllYears(...args)
      assert(organisation)
      const registration =
        organisation.registrations[toRegistrationNumber('REG123')]
      registration.accreditations = accreditationsOf(registration)
      return organisation
    })
  }

  it("stores the number of the read model's accreditation for the year", async () => {
    const env = await createEnvironment()
    withReadModelAccreditations(env, (registration) => ({
      [ACCREDITED_YEAR]: {
        ...registration.accreditations[ACCREDITED_YEAR],
        accreditationNumber: toAccreditationNumber('ACC-HELD-ELSEWHERE')
      }
    }))

    const response = await submit(
      env,
      payloadWithReceived([{ rowId: '1001', tonnageReceived: 100 }])
    )

    const body = JSON.parse(response.payload)
    const stored = await storedAfterReplication(env, body.summaryLogId)
    expect(stored?.accreditationNumber).toBe('ACC-HELD-ELSEWHERE')
  })

  it('stores a summary log as registered-only when the read model holds no accreditation for the year', async () => {
    const env = await createEnvironment()
    withReadModelAccreditations(env, () => ({}))

    const response = await submit(
      env,
      payloadWithReceived([{ rowId: '1001', tonnageReceived: 100 }])
    )

    const body = JSON.parse(response.payload)
    const stored = await storedAfterReplication(env, body.summaryLogId)
    expect(stored?.accreditationNumber).toBeNull()
  })

  it('returns 422 for an invalid year', async () => {
    const env = await createEnvironment()

    const response = await submit(
      env,
      payloadWithReceived([{ rowId: '1001', tonnageReceived: 100 }]),
      { year: /** @type {*} */ ('not-a-year') }
    )

    expect(response.statusCode).toBe(StatusCodes.UNPROCESSABLE_ENTITY)
  })

  it('answers with a conflict when another submission for the registration is in progress', async () => {
    const env = await createEnvironment()
    await env.summaryLogsRepository.insert(
      toSummaryLogId('another-submission'),
      summaryLogFactory.submitting({
        ...ledgerIdOf(env),
        year: ACCREDITED_YEAR
      })
    )

    const response = await submit(
      env,
      payloadWithReceived([{ rowId: '1001', tonnageReceived: 100 }])
    )

    expect(response.statusCode).toBe(StatusCodes.CONFLICT)
  })

  it("supersedes the registration's earlier submission with a later one", async () => {
    const env = await createEnvironment()
    const first = await submit(
      env,
      payloadWithReceived([{ rowId: '1001', tonnageReceived: 100 }])
    )
    expect(first.statusCode).toBe(StatusCodes.OK)

    await env.server.laggingStores.timePassesBetweenRequests()
    const second = await submit(
      env,
      payloadWithReceived([{ rowId: '1001', tonnageReceived: 150 }])
    )

    expect(second.statusCode).toBe(StatusCodes.OK)
    const { summaryLogId } = JSON.parse(second.payload)
    await env.server.laggingStores.settled()
    const stored = await env.summaryLogsRepository.findById(summaryLogId)
    expect(stored?.summaryLog.validatedAgainstSummaryLogId).toBe(
      JSON.parse(first.payload).summaryLogId
    )
    const balance = await getWasteBalance(env)
    expect(balance.amount).toBe(150)
  })

  // The interleavings below happen between the validate and submit steps of one
  // request, so a spy on the exclusive transition is the only seam to place them.
  // It also captures the id the route minted, which a conflict answer omits.
  /**
   * @param {Environment} env
   * @param {() => Promise<unknown>} interleave
   */
  const beforeTransitionToSubmitting = (env, interleave) => {
    const original = env.summaryLogsRepository.transitionToSubmittingExclusive
    /** @type {{ summaryLogId: string | undefined }} */
    const minted = { summaryLogId: undefined }
    vi.spyOn(
      env.summaryLogsRepository,
      'transitionToSubmittingExclusive'
    ).mockImplementation(async (summaryLogId) => {
      minted.summaryLogId = summaryLogId
      await interleave()
      await env.server.laggingStores.settled()
      return original(summaryLogId)
    })
    return minted
  }

  /**
   * @param {Environment} env
   * @param {string | undefined} summaryLogId
   */
  const storedAfterReplication = async (env, summaryLogId) => {
    assert(summaryLogId)
    await env.server.laggingStores.settled()
    const stored = await env.summaryLogsRepository.findById(
      toSummaryLogId(summaryLogId)
    )
    return stored?.summaryLog
  }

  it('answers with a conflict and supersedes the log when a submission landed while it validated', async () => {
    const env = await createEnvironment()
    const minted = beforeTransitionToSubmitting(env, () =>
      env.summaryLogsRepository.insert(
        toSummaryLogId('landed-meanwhile'),
        summaryLogFactory.submitted({
          ...ledgerIdOf(env),
          year: ACCREDITED_YEAR
        })
      )
    )

    const response = await submit(
      env,
      payloadWithReceived([{ rowId: '1001', tonnageReceived: 100 }])
    )

    expect(response.statusCode).toBe(StatusCodes.CONFLICT)
    expect(JSON.parse(response.payload)).toMatchObject({
      summaryLogId: minted.summaryLogId,
      reason: 'newer_submission'
    })
    const superseded = await storedAfterReplication(env, minted.summaryLogId)
    expect(superseded?.status).toBe(SUMMARY_LOG_STATUS.SUPERSEDED)
  })

  it('answers 500 and leaves the log submission-failed when the submit step throws', async () => {
    const env = await createEnvironment()
    const minted = beforeTransitionToSubmitting(env, () => {
      // The faked clock does not move within a tick; the report must be
      // submitted after the log was created to make it stale.
      vi.advanceTimersByTime(1)
      return createAndSubmitReport(
        env.server.app.reportsRepository,
        env.server.laggingStores,
        {
          ...env.reportKey,
          year: ACCREDITED_YEAR
        }
      )
    })

    const response = await submit(
      env,
      payloadWithReceived([{ rowId: '1001', tonnageReceived: 100 }])
    )

    expect(response.statusCode).toBe(StatusCodes.INTERNAL_SERVER_ERROR)
    expect(JSON.parse(response.payload).summaryLogId).toBe(minted.summaryLogId)
    const failed = await storedAfterReplication(env, minted.summaryLogId)
    expect(failed?.status).toBe(SUMMARY_LOG_STATUS.SUBMISSION_FAILED)
  })

  it('answers 500 and leaves the log validation-failed when the validate step throws', async () => {
    const env = await createEnvironment()
    vi.spyOn(env.summaryLogsRepository, 'update').mockRejectedValueOnce(
      new Error('write failed')
    )

    const response = await submit(
      env,
      payloadWithReceived([{ rowId: '1001', tonnageReceived: 100 }])
    )

    expect(response.statusCode).toBe(StatusCodes.INTERNAL_SERVER_ERROR)
    const { summaryLogId } = JSON.parse(response.payload)
    const failed = await storedAfterReplication(env, summaryLogId)
    expect(failed?.status).toBe(SUMMARY_LOG_STATUS.VALIDATION_FAILED)
  })

  it('answers 500 even when the failing step threw an error carrying its own status', async () => {
    const env = await createEnvironment()
    const minted = beforeTransitionToSubmitting(env, async () => {
      vi.spyOn(env.summaryLogsRepository, 'update').mockRejectedValueOnce(
        Boom.conflict('version conflict while finalising')
      )
    })

    const response = await submit(
      env,
      payloadWithReceived([{ rowId: '1001', tonnageReceived: 100 }])
    )

    expect(response.statusCode).toBe(StatusCodes.INTERNAL_SERVER_ERROR)
    const failed = await storedAfterReplication(env, minted.summaryLogId)
    expect(failed?.status).toBe(SUMMARY_LOG_STATUS.SUBMISSION_FAILED)
  })

  it('rejects a table with no rows, since an empty table is omitted', async () => {
    const env = await createEnvironment()

    const response = await submit(env, {
      meta: META,
      data: {
        RECEIVED_LOADS_FOR_REPROCESSING: {
          headers: REPROCESSOR_RECEIVED_HEADERS,
          rows: []
        }
      }
    })

    expect(response.statusCode).toBe(StatusCodes.UNPROCESSABLE_ENTITY)
    expect(JSON.parse(response.payload)).not.toHaveProperty('summaryLogId')
  })

  it('rejects a row whose length differs from its headers', async () => {
    const env = await createEnvironment()

    const response = await submit(env, {
      meta: META,
      data: {
        RECEIVED_LOADS_FOR_REPROCESSING: {
          headers: REPROCESSOR_RECEIVED_HEADERS,
          rows: [['1001', '2026-01-15']]
        }
      }
    })

    expect(response.statusCode).toBe(StatusCodes.UNPROCESSABLE_ENTITY)
    expect(JSON.parse(response.payload)).not.toHaveProperty('summaryLogId')
  })

  it('answers not found for an unknown registration before writing anything', async () => {
    const env = await createEnvironment()
    const insert = vi.spyOn(env.summaryLogsRepository, 'insert')

    const response = await env.server.inject({
      method: 'POST',
      url: submitUrl(
        env.organisationId,
        'no-such-registration',
        ACCREDITED_YEAR
      ),
      payload: payloadWithReceived([{ rowId: '1001', tonnageReceived: 100 }]),
      ...asOperator()
    })

    expect(response.statusCode).toBe(StatusCodes.NOT_FOUND)
    expect(insert).not.toHaveBeenCalled()
  })

  it('rejects a payload that names the template, since it is inferred from the registration', async () => {
    const env = await createEnvironment()

    const response = await submit(env, {
      ...payloadWithReceived([{ rowId: '1001', tonnageReceived: 100 }]),
      meta: { ...META, PROCESSING_TYPE: 'REPROCESSOR_OUTPUT' }
    })

    expect(response.statusCode).toBe(StatusCodes.UNPROCESSABLE_ENTITY)
    expect(JSON.parse(response.payload)).not.toHaveProperty('summaryLogId')
  })

  it('requires the organisation write scope', async () => {
    const env = await createEnvironment()

    const response = await env.server.inject({
      method: 'POST',
      url: submitUrl(env.organisationId, env.registrationId, ACCREDITED_YEAR),
      payload: payloadWithReceived([{ rowId: '1001', tonnageReceived: 100 }])
    })

    expect(response.statusCode).toBe(StatusCodes.UNAUTHORIZED)
  })

  it('refuses a user without the organisation write scope', async () => {
    const env = await createEnvironment()

    const response = await env.server.inject({
      method: 'POST',
      url: submitUrl(env.organisationId, env.registrationId, ACCREDITED_YEAR),
      payload: payloadWithReceived([{ rowId: '1001', tonnageReceived: 100 }]),
      ...asRegulator()
    })

    expect(response.statusCode).toBe(StatusCodes.FORBIDDEN)
  })

  it('is not registered when the dev endpoints flag is off', async () => {
    const env = await setupWasteBalanceIntegrationEnvironment({
      processingType: 'reprocessor',
      reprocessingType: 'input'
    })

    const response = await submit(
      env,
      payloadWithReceived([{ rowId: '1001', tonnageReceived: 100 }])
    )

    expect(response.statusCode).toBe(StatusCodes.NOT_FOUND)
  })
})
