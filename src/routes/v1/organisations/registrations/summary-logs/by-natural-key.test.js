import { nextYear, toYear } from '#common/helpers/dates/year.js'
import {
  createInMemoryOrganisationReadRepository,
  accreditationsByYear,
  buildReadAccreditation,
  buildReadOrganisation,
  buildReadReprocessorRegistration,
  ACCREDITATION_NUMBER,
  REPROCESSOR_NUMBER,
  accreditation,
  reprocessor
} from '#organisation-read-model/test-support.js'
import { randomUUID } from 'node:crypto'

import { StatusCodes } from 'http-status-codes'

import { createInMemoryUploadsRepository } from '#adapters/repositories/uploads/inmemory.js'
import { PROCESSING_TYPES } from '#summary-logs/domain/meta-fields.js'
import {
  NO_PRIOR_SUBMISSION,
  SUMMARY_LOG_STATUS,
  transitionStatus
} from '#summary-logs/domain/status.js'
import { createOrganisationBuilders } from '#repositories/organisations/contract/test-data.js'
import {
  toOrganisationNumber,
  toRegistrationNumber
} from '#domain/organisations/numbers.js'
import {
  buildSummaryLogCommit,
  buildSummaryLogCommitFor,
  summaryLogFactory,
  createInMemorySummaryLogsRepository
} from '#summary-logs/test-support.js'
import { auditSummaryLogDownload } from '#summary-logs/auditing/summary-logs.js'
import { config } from '#root/config.js'
import { createTestServer } from '#test/create-test-server.js'
import { asOperator, asServiceMaintainer } from '#test/inject-auth.js'
import { createMockLogger } from '#test/mock-logger.js'
import { partialMock } from '#test/type-helpers.js'
import { signedCallback } from '#test/upload-callback.js'
import { setupAuthContext } from '#vite/helpers/setup-auth-mocking.js'
import { toSummaryLogId } from '#summary-logs/domain/ids.js'
import { keepTheClockIn2026 } from './clock-test-helpers.js'

const { buildOrganisation } = createOrganisationBuilders()

/** @import { SummaryLogsRepository } from '#summary-logs/repository/port.js' */

vi.mock('#summary-logs/auditing/summary-logs.js', () => ({
  auditSummaryLogSubmit: vi.fn(),
  auditSummaryLogDownload: vi.fn()
}))

const REGISTERED_ONLY_NUMBER = toRegistrationNumber('R26ER5001180099PL')
const YEAR = toYear(2026)

const accredited = accreditation()
const registeredOnlyRegistration = reprocessor({
  registrationNumber: REGISTERED_ONLY_NUMBER
})
const accreditedRegistration = reprocessor({ accreditationId: accredited.id })
const organisation = buildOrganisation({
  registrations: [registeredOnlyRegistration, accreditedRegistration],
  accreditations: [accredited]
})

const { organisationNumber } = organisation

/** The organisation as the read model serves it. */
const servedOrganisation = buildReadOrganisation({
  organisationNumber,
  registrations: {
    [REGISTERED_ONLY_NUMBER]: buildReadReprocessorRegistration(),
    [REPROCESSOR_NUMBER]: buildReadReprocessorRegistration({
      accreditations: accreditationsByYear(
        buildReadAccreditation({
          year: YEAR,
          accreditationNumber: ACCREDITATION_NUMBER
        })
      )
    })
  }
})
const registeredOnlyLog = {
  registrationId: registeredOnlyRegistration.id,
  accreditationId: null,
  organisationNumber,
  registrationNumber: REGISTERED_ONLY_NUMBER,
  accreditationNumber: null
}
const accreditedLog = {
  registrationId: accreditedRegistration.id,
  accreditationId: accredited.id,
  organisationNumber,
  registrationNumber: REPROCESSOR_NUMBER,
  accreditationNumber: ACCREDITATION_NUMBER
}

const registrations = `/organisations/${organisationNumber}/registrations`
const summaryLogs = `${registrations}/${REPROCESSOR_NUMBER}/summary-logs`

const uploadAddresses = [
  {
    kind: 'registered-only',
    uploads: `${registrations}/${REGISTERED_ONLY_NUMBER}/summary-logs/${YEAR}`,
    registrationNumber: REGISTERED_ONLY_NUMBER,
    accreditationNumber: null
  },
  {
    kind: 'accredited',
    uploads: `${registrations}/${REPROCESSOR_NUMBER}/accreditations/${YEAR}/summary-log`,
    registrationNumber: REPROCESSOR_NUMBER,
    accreditationNumber: ACCREDITATION_NUMBER
  }
]

const redirect = { redirectUrl: 'https://frontend.test/redirect' }

/** @param {string} uploadRegistrationNumber */
const uploadCompletedFor = (uploadRegistrationNumber) => ({
  uploadStatus: 'ready',
  form: {
    summaryLogUpload: {
      fileId: 'file-uploaded',
      filename: 'summary-log.xlsx',
      fileStatus: 'complete',
      s3Bucket: 're-ex-summary-logs',
      s3Key: `/organisations/${organisationNumber}/registrations/${uploadRegistrationNumber}/upload-1/file-uploaded`
    }
  },
  numberOfRejectedFiles: 0
})

describe('summary-log routes by natural key', () => {
  keepTheClockIn2026()

  setupAuthContext()

  /** @type {Awaited<ReturnType<typeof createTestServer>>} */
  let server
  /** @type {ReturnType<typeof createInMemoryUploadsRepository>} */
  let uploadsRepository
  /** @type {SummaryLogsRepository} */
  let summaryLogsRepository

  const startServer = () =>
    createTestServer({
      repositories: {
        organisationReadRepository: createInMemoryOrganisationReadRepository([
          servedOrganisation
        ]),
        summaryLogsRepository: () => summaryLogsRepository,
        uploadsRepository
      },
      workers: {
        summaryLogsWorker: {
          validate: vi.fn(),
          submit: vi.fn().mockResolvedValue(undefined)
        }
      }
    })

  beforeEach(async () => {
    uploadsRepository = createInMemoryUploadsRepository()
    summaryLogsRepository =
      createInMemorySummaryLogsRepository()(createMockLogger())

    server = await startServer()
  })

  afterEach(async () => {
    await server.stop()
  })

  /**
   * @typedef {(typeof registeredOnlyLog | typeof accreditedLog) & {
   *   [field: string]: unknown
   * }} SeedOverrides
   */

  /**
   * Stores a summary log under the numbers an upload stores.
   *
   * @param {SeedOverrides} overrides
   * @param {(overrides: object) => object} build
   */
  const seed = async (overrides, build) => {
    const summaryLogId = toSummaryLogId(randomUUID())
    await summaryLogsRepository.insert(
      summaryLogId,
      partialMock(
        build({ organisationId: organisation.id, year: YEAR, ...overrides })
      )
    )
    return {
      summaryLogId,
      ...(await summaryLogsRepository.findById(summaryLogId, 1))
    }
  }

  /**
   * A summary log ready to submit: validated against no prior submission.
   *
   * @param {SeedOverrides} overrides
   * @param {import('#summary-logs/domain/commit.js').SummaryLogCommit} [commit]
   */
  const seedValidated = async (overrides, commit = buildSummaryLogCommit()) => {
    const { summaryLogId, version, summaryLog } = await seed(
      overrides,
      summaryLogFactory.validating
    )
    await summaryLogsRepository.update(summaryLogId, version, {
      ...transitionStatus(summaryLog, SUMMARY_LOG_STATUS.VALIDATED),
      meta: { PROCESSING_TYPE: PROCESSING_TYPES.REPROCESSOR_INPUT },
      commit
    })
    await summaryLogsRepository.findById(summaryLogId, version + 1)
    return summaryLogId
  }

  describe.each(uploadAddresses)(
    'uploading a $kind summary log',
    ({ uploads, registrationNumber, accreditationNumber }) => {
      it('starts the upload under the registration numbers, with its callback under the same address', async () => {
        const response = await server.inject({
          method: 'POST',
          url: uploads,
          payload: redirect,
          ...asOperator()
        })

        expect(response.statusCode).toBe(StatusCodes.CREATED)
        const { summaryLogId } = JSON.parse(response.payload)
        expect(uploadsRepository.initiateCalls.at(-1)).toMatchObject({
          organisationNumber,
          registrationNumber,
          callbackUrl: `${config.get('appBaseUrl')}${signedCallback(`${uploads}/${summaryLogId}/upload-completed`)}`
        })
      })

      it('stores the summary log for the registration, year and accreditation when the upload completes', async () => {
        const summaryLogId = toSummaryLogId(randomUUID())

        const response = await server.inject({
          method: 'POST',
          url: signedCallback(`${uploads}/${summaryLogId}/upload-completed`),
          payload: uploadCompletedFor(registrationNumber)
        })

        expect(response.statusCode).toBe(StatusCodes.ACCEPTED)
        const stored = await summaryLogsRepository.findById(summaryLogId, 1)
        expect(stored.summaryLog).toMatchObject({
          organisationNumber,
          registrationNumber,
          year: YEAR,
          accreditationNumber
        })
        expect(stored.summaryLog).not.toHaveProperty('organisationId')
        expect(stored.summaryLog).not.toHaveProperty('registrationId')
      })
    }
  )

  describe.each([
    {
      kind: 'registered-only',
      log: {
        ...accreditedLog,
        accreditationId: null,
        accreditationNumber: null
      },
      ledgerAccreditation: { kind: 'registeredOnly' }
    },
    {
      kind: 'accredited',
      log: accreditedLog,
      ledgerAccreditation: {
        kind: 'accredited',
        accreditationNumber: ACCREDITATION_NUMBER
      }
    }
  ])('a $kind summary log', ({ log, ledgerAccreditation }) => {
    it('is read with the ledger accreditation it was uploaded to, apart from its cover sheet', async () => {
      const { summaryLogId } = await seed(
        {
          ...log,
          meta: {
            PROCESSING_TYPE: PROCESSING_TYPES.REPROCESSOR_INPUT,
            ACCREDITATION_NUMBER: 'COVER-SHEET-NUMBER'
          }
        },
        summaryLogFactory.validated
      )

      const response = await server.inject({
        method: 'GET',
        url: `${summaryLogs}/${summaryLogId}`,
        ...asOperator()
      })

      expect(response.statusCode).toBe(StatusCodes.OK)
      const body = JSON.parse(response.payload)
      expect(body.ledgerAccreditation).toEqual(ledgerAccreditation)
      expect(body.accreditationNumber).toBe('COVER-SHEET-NUMBER')
    })
  })

  it('stores a registered-only upload as registered-only when the registration is accredited', async () => {
    const summaryLogId = toSummaryLogId(randomUUID())

    const response = await server.inject({
      method: 'POST',
      url: signedCallback(
        `${summaryLogs}/${YEAR}/${summaryLogId}/upload-completed`
      ),
      payload: uploadCompletedFor(REPROCESSOR_NUMBER)
    })

    expect(response.statusCode).toBe(StatusCodes.ACCEPTED)
    const stored = await summaryLogsRepository.findById(summaryLogId, 1)
    expect(stored.summaryLog).toMatchObject({
      registrationNumber: REPROCESSOR_NUMBER,
      accreditationNumber: null
    })
  })

  it('validates a registered-only upload against the prior registered-only submission, not the accredited one', async () => {
    await seed(accreditedLog, summaryLogFactory.submitted)
    const summaryLogId = toSummaryLogId(randomUUID())

    await server.inject({
      method: 'POST',
      url: signedCallback(
        `${summaryLogs}/${YEAR}/${summaryLogId}/upload-completed`
      ),
      payload: uploadCompletedFor(REPROCESSOR_NUMBER)
    })

    const stored = await summaryLogsRepository.findById(summaryLogId, 1)
    expect(stored.summaryLog.validatedAgainstSummaryLogId).toBe(
      NO_PRIOR_SUBMISSION
    )
  })

  describe('a summary log', () => {
    /** @param {object} [overrides] */
    const seedOwn = (overrides = {}) =>
      seedValidated({ ...accreditedLog, ...overrides })

    it('is read under its registration, whatever its year', async () => {
      const summaryLogId = toSummaryLogId(
        await seedOwn({ year: toYear(YEAR - 1) })
      )

      const response = await server.inject({
        method: 'GET',
        url: `${summaryLogs}/${summaryLogId}`,
        ...asOperator()
      })

      expect(response.statusCode).toBe(StatusCodes.OK)
      const body = JSON.parse(response.payload)
      expect(body.status).toBe(SUMMARY_LOG_STATUS.VALIDATED)
      expect(body).not.toHaveProperty('accreditationId')
    })

    it('reads as the default status while its upload is in progress', async () => {
      const response = await server.inject({
        method: 'GET',
        url: `${summaryLogs}/${randomUUID()}`,
        ...asOperator()
      })

      expect(response.statusCode).toBe(StatusCodes.OK)
      expect(JSON.parse(response.payload).status).toBe(
        SUMMARY_LOG_STATUS.PREPROCESSING
      )
    })

    it('is submitted, answering with its own address', async () => {
      const summaryLogId = toSummaryLogId(
        await seedValidated(
          accreditedLog,
          await buildSummaryLogCommitFor(
            createInMemoryOrganisationReadRepository([servedOrganisation])(),
            { ...accreditedLog, year: YEAR }
          )
        )
      )

      const response = await server.inject({
        method: 'POST',
        url: `${summaryLogs}/${summaryLogId}/submit`,
        ...asOperator()
      })

      expect(response.statusCode).toBe(StatusCodes.OK)
      expect(response.headers.location).toBe(`${summaryLogs}/${summaryLogId}`)
    })

    it('has its file downloaded', async () => {
      const summaryLogId = toSummaryLogId(await seedOwn())

      const response = await server.inject({
        method: 'GET',
        url: `${summaryLogs}/${summaryLogId}/file`,
        ...asServiceMaintainer()
      })

      expect(response.statusCode).toBe(StatusCodes.MOVED_TEMPORARILY)
    })

    it('has its document read', async () => {
      const summaryLogId = toSummaryLogId(await seedOwn())

      const response = await server.inject({
        method: 'GET',
        url: `${summaryLogs}/${summaryLogId}/document`,
        ...asServiceMaintainer()
      })

      expect(response.statusCode).toBe(StatusCodes.OK)
      const body = JSON.parse(response.payload)
      expect(body).toMatchObject({ year: YEAR, status: 'validated' })
      expect(body).not.toHaveProperty('accreditationId')
    })

    it.each([
      ['another organisation', { organisationNumber: '999999' }],
      [
        'another registration',
        { registrationNumber: registeredOnlyLog.registrationNumber }
      ]
    ])('is not found when it belongs to %s', async (_, overrides) => {
      const summaryLogId = toSummaryLogId(await seedOwn(overrides))

      const responses = await Promise.all(
        [
          { method: 'GET', suffix: '', auth: asOperator() },
          { method: 'POST', suffix: '/submit', auth: asOperator() },
          { method: 'GET', suffix: '/file', auth: asServiceMaintainer() },
          { method: 'GET', suffix: '/document', auth: asServiceMaintainer() }
        ].map(({ method, suffix, auth }) =>
          server.inject({
            method,
            url: `${summaryLogs}/${summaryLogId}${suffix}`,
            ...auth
          })
        )
      )

      expect(responses.map(({ statusCode }) => statusCode)).toEqual(
        Array(4).fill(StatusCodes.NOT_FOUND)
      )
    })

    it.each([
      [
        'another organisation',
        { organisationNumber: toOrganisationNumber('999999') }
      ],
      [
        'another registration',
        { registrationNumber: registeredOnlyLog.registrationNumber }
      ]
    ])(
      'has no file downloaded by its file id when it belongs to %s',
      async (_, overrides) => {
        const fileId = `file-${randomUUID()}`
        await seed(
          { ...accreditedLog, ...overrides, file: { id: fileId } },
          summaryLogFactory.submitted
        )

        const response = await server.inject({
          method: 'GET',
          url: `${summaryLogs}/files/${fileId}`,
          ...asServiceMaintainer()
        })

        expect(response.statusCode).toBe(StatusCodes.NOT_FOUND)
      }
    )

    it('has a file downloaded by its file id', async () => {
      const fileId = `file-${randomUUID()}`
      await seed(
        { ...accreditedLog, file: { id: fileId } },
        summaryLogFactory.submitted
      )

      const response = await server.inject({
        method: 'GET',
        url: `${summaryLogs}/files/${fileId}`,
        ...asServiceMaintainer()
      })

      expect(response.statusCode).toBe(StatusCodes.MOVED_TEMPORARILY)
    })
  })

  it.each([
    [
      'creating under a registration with no accreditation',
      'POST',
      `${registrations}/${REGISTERED_ONLY_NUMBER}/accreditations/${YEAR}/summary-log`,
      redirect
    ],
    [
      'creating for a year the registration has no accreditation for',
      'POST',
      `${registrations}/${REPROCESSOR_NUMBER}/accreditations/2025/summary-log`,
      redirect
    ],
    [
      'creating under an unknown registration',
      'POST',
      `${registrations}/R26XX0000000000PL/summary-logs/${YEAR}`,
      redirect
    ],
    [
      'completing an upload under an unknown registration',
      'POST',
      signedCallback(
        `${registrations}/R26XX0000000000PL/summary-logs/${YEAR}/${randomUUID()}/upload-completed`
      ),
      uploadCompletedFor('R26XX0000000000PL')
    ],
    [
      'completing an upload under a registration with no accreditation',
      'POST',
      signedCallback(
        `${registrations}/${REGISTERED_ONLY_NUMBER}/accreditations/${YEAR}/summary-log/${randomUUID()}/upload-completed`
      ),
      uploadCompletedFor(REGISTERED_ONLY_NUMBER)
    ],
    [
      'reading under an unknown registration',
      'GET',
      `${registrations}/R26XX0000000000PL/summary-logs/${randomUUID()}`,
      undefined
    ]
  ])('returns 404 for %s', async (_, method, url, payload) => {
    const response = await server.inject({
      method,
      url,
      payload,
      ...asOperator()
    })

    expect(response.statusCode).toBe(StatusCodes.NOT_FOUND)
  })

  it('returns 422 when creating for a future year', async () => {
    const response = await server.inject({
      method: 'POST',
      url: `${registrations}/${REGISTERED_ONLY_NUMBER}/summary-logs/2099`,
      payload: redirect,
      ...asOperator()
    })

    expect(response.statusCode).toBe(StatusCodes.UNPROCESSABLE_ENTITY)
  })

  describe('creating for next year', () => {
    const nextYearUploads = `${registrations}/${REGISTERED_ONLY_NUMBER}/summary-logs/${nextYear(YEAR)}`

    beforeEach(() => {
      vi.useFakeTimers({
        toFake: ['Date'],
        now: new Date(`${YEAR}-06-01T12:00:00.000Z`)
      })
    })

    afterEach(() => {
      vi.useRealTimers()
      config.reset('openNextYear')
    })

    it('starts the upload while next year is open', async () => {
      config.set('openNextYear', true)

      const response = await server.inject({
        method: 'POST',
        url: nextYearUploads,
        payload: redirect,
        ...asOperator()
      })

      expect(response.statusCode).toBe(StatusCodes.CREATED)
    })

    it('returns 422 while next year is closed', async () => {
      const response = await server.inject({
        method: 'POST',
        url: nextYearUploads,
        payload: redirect,
        ...asOperator()
      })

      expect(response.statusCode).toBe(StatusCodes.UNPROCESSABLE_ENTITY)
    })
  })

  describe('after the correction deadline', () => {
    const deadlines = [
      {
        kind: 'registered-only',
        uploads: uploadAddresses[0].uploads,
        log: registeredOnlyLog,
        lastDay: '2027-03-20',
        dayAfter: '2027-03-21'
      },
      {
        kind: 'accredited',
        uploads: uploadAddresses[1].uploads,
        log: accreditedLog,
        lastDay: '2027-02-27',
        dayAfter: '2027-02-28'
      }
    ]

    /** @param {string} requestedAt */
    const requestOn = (requestedAt) => vi.setSystemTime(new Date(requestedAt))

    /** @param {string} lastDay */
    const uploadsClosed = (lastDay) => ({
      errors: [
        {
          status: '409',
          code: 'summary-log-uploads-closed',
          title: 'Summary log uploads for this year have closed',
          meta: { reason: 'deadlinePassed', period: { to: lastDay } }
        }
      ]
    })

    /** @param {typeof registeredOnlyLog | typeof accreditedLog} log */
    const seedReadyToSubmit = async (log) =>
      toSummaryLogId(
        await seedValidated(
          log,
          await buildSummaryLogCommitFor(
            createInMemoryOrganisationReadRepository([servedOrganisation])(),
            { ...log, year: YEAR }
          )
        )
      )

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] })
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    describe.each(deadlines)(
      'a $kind 2026 summary log',
      ({ uploads, log, lastDay, dayAfter }) => {
        it('starts an upload on its last correction day', async () => {
          requestOn(`${lastDay}T23:59:59.999Z`)

          const response = await server.inject({
            method: 'POST',
            url: uploads,
            payload: redirect,
            ...asOperator()
          })

          expect(response.statusCode).toBe(StatusCodes.CREATED)
        })

        it('refuses to start an upload the day after its last correction day with 409 summary-log-uploads-closed', async () => {
          requestOn(`${dayAfter}T00:00:00.000Z`)

          const response = await server.inject({
            method: 'POST',
            url: uploads,
            payload: redirect,
            ...asOperator()
          })

          expect(response.statusCode).toBe(StatusCodes.CONFLICT)
          expect(response.headers['content-type']).toContain(
            'application/vnd.api+json'
          )
          expect(JSON.parse(response.payload)).toEqual(uploadsClosed(lastDay))
          expect(uploadsRepository.initiateCalls).toHaveLength(0)
        })

        it('accepts the upload-completed callback the day after its last correction day', async () => {
          const summaryLogId = toSummaryLogId(randomUUID())
          requestOn(`${dayAfter}T00:00:00.000Z`)

          const response = await server.inject({
            method: 'POST',
            url: signedCallback(`${uploads}/${summaryLogId}/upload-completed`),
            payload: uploadCompletedFor(log.registrationNumber)
          })

          expect(response.statusCode).toBe(StatusCodes.ACCEPTED)
        })

        it('submits on its last correction day', async () => {
          const summaryLogId = await seedReadyToSubmit(log)
          requestOn(`${lastDay}T23:59:59.999Z`)

          const response = await server.inject({
            method: 'POST',
            url: `${registrations}/${log.registrationNumber}/summary-logs/${summaryLogId}/submit`,
            ...asOperator()
          })

          expect(response.statusCode).toBe(StatusCodes.OK)
        })

        it('refuses a submit the day after its last correction day, leaving the log validated', async () => {
          const summaryLogId = await seedReadyToSubmit(log)
          requestOn(`${dayAfter}T00:00:00.000Z`)

          const response = await server.inject({
            method: 'POST',
            url: `${registrations}/${log.registrationNumber}/summary-logs/${summaryLogId}/submit`,
            ...asOperator()
          })

          expect(response.statusCode).toBe(StatusCodes.CONFLICT)
          expect(JSON.parse(response.payload)).toEqual(uploadsClosed(lastDay))
          const stored = await summaryLogsRepository.findById(summaryLogId)
          expect(stored?.summaryLog.status).toBe(SUMMARY_LOG_STATUS.VALIDATED)
        })

        it('lets the operator view their 2026 summary log the day after its last correction day', async () => {
          const summaryLogId = await seedReadyToSubmit(log)
          requestOn(`${dayAfter}T00:00:00.000Z`)

          const response = await server.inject({
            method: 'GET',
            url: `${registrations}/${log.registrationNumber}/summary-logs/${summaryLogId}`,
            ...asOperator()
          })

          expect(response.statusCode).toBe(StatusCodes.OK)
          expect(JSON.parse(response.payload).status).toBe(
            SUMMARY_LOG_STATUS.VALIDATED
          )
        })
      }
    )

    it('starts a 2027 upload on the day 2026 closes for accredited uploads', async () => {
      requestOn('2027-02-28T00:00:00.000Z')

      const response = await server.inject({
        method: 'POST',
        url: `${registrations}/${REGISTERED_ONLY_NUMBER}/summary-logs/${nextYear(YEAR)}`,
        payload: redirect,
        ...asOperator()
      })

      expect(response.statusCode).toBe(StatusCodes.CREATED)
    })

    it('returns 422, not 409, for a closed year the registration was not active in', async () => {
      requestOn('2027-03-21T00:00:00.000Z')

      const response = await server.inject({
        method: 'POST',
        url: `${registrations}/${REGISTERED_ONLY_NUMBER}/summary-logs/${YEAR - 1}`,
        payload: redirect,
        ...asOperator()
      })

      expect(response.statusCode).toBe(StatusCodes.UNPROCESSABLE_ENTITY)
      expect(JSON.parse(response.payload)).toEqual({
        statusCode: StatusCodes.UNPROCESSABLE_ENTITY,
        error: 'Unprocessable Entity',
        message: 'Registration is not approved and active in 2025'
      })
    })
  })

  describe("a registration's summary-log files", () => {
    const files = `${registrations}/${REGISTERED_ONLY_NUMBER}/summary-logs/files`
    const fileId = 'file-submitted'

    beforeEach(async () => {
      await seed(
        {
          ...registeredOnlyLog,
          file: { id: fileId },
          meta: { REGISTRATION_NUMBER: REGISTERED_ONLY_NUMBER }
        },
        summaryLogFactory.submitted
      )
    })

    it('downloads a file by its id', async () => {
      const response = await server.inject({
        method: 'GET',
        url: `${files}/${fileId}`,
        ...asServiceMaintainer()
      })

      expect(response.statusCode).toBe(StatusCodes.MOVED_TEMPORARILY)
    })

    it('audits the download of a file by its id', async () => {
      vi.mocked(auditSummaryLogDownload).mockClear()

      await server.inject({
        method: 'GET',
        url: `${files}/${fileId}`,
        ...asServiceMaintainer()
      })

      expect(auditSummaryLogDownload).toHaveBeenCalledWith(expect.anything(), {
        summaryLogId: fileId,
        organisationNumber,
        registrationNumber: registeredOnlyLog.registrationNumber,
        accreditationNumber: null
      })
    })

    it('does not find a file no summary log holds', async () => {
      const response = await server.inject({
        method: 'GET',
        url: `${files}/file-unknown`,
        ...asServiceMaintainer()
      })

      expect(response.statusCode).toBe(StatusCodes.NOT_FOUND)
    })

    it.each([
      ['refuses an unauthenticated caller', {}, StatusCodes.UNAUTHORIZED],
      [
        'refuses a caller holding neither scope',
        asServiceMaintainer({ scope: ['standardUser'] }),
        StatusCodes.FORBIDDEN
      ]
    ])('%s a file by its id', async (_, auth, statusCode) => {
      const response = await server.inject({
        method: 'GET',
        url: `${files}/${fileId}`,
        ...auth
      })

      expect(response.statusCode).toBe(statusCode)
    })

    it("downloads a file's records as CSV", async () => {
      const response = await server.inject({
        method: 'GET',
        url: `${files}/${fileId}/records.csv`,
        ...asServiceMaintainer()
      })

      expect(response.statusCode).toBe(StatusCodes.OK)
      expect(response.headers['content-type']).toContain('text/csv')
    })

    it('does not find a file under an unknown registration', async () => {
      const response = await server.inject({
        method: 'GET',
        url: `${registrations}/R26XX0000000000PL/summary-logs/files/${fileId}`,
        ...asServiceMaintainer()
      })

      expect(response.statusCode).toBe(StatusCodes.NOT_FOUND)
    })
  })
})
