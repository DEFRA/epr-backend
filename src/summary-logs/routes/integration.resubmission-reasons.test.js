import { toYear } from '#common/helpers/dates/year.js'
import { http, HttpResponse } from 'msw'
import { ObjectId } from 'mongodb'
import { StatusCodes } from 'http-status-codes'

import { MONTHLY_PERIODS } from '#reports/index.js'
import { setupAuthContext } from '#vite/helpers/setup-auth-mocking.js'
import { asSupport } from '#test/inject-auth.js'

import {
  createReprocessorReceivedRowValues,
  createWasteBalanceMeta,
  fileIdOf,
  REPROCESSOR_RECEIVED_HEADERS,
  setupWasteBalanceIntegrationEnvironment,
  submitReport,
  submitted,
  TEST_ORGANISATION_NUMBER,
  TEST_REGISTRATION_NUMBER
} from './integration-test-helpers.js'

const TABLE_HEADER_ROW = 7
const FIRST_DATA_ROW = TABLE_HEADER_ROW + 1
const YEAR = toYear(2026)
const JANUARY_MONTHLY = {
  year: YEAR,
  cadence: /** @type {const} */ ('monthly'),
  period: MONTHLY_PERIODS.January
}

const reasonsUrl = (/** @type {number} */ period = MONTHLY_PERIODS.January) =>
  `/organisations/${TEST_ORGANISATION_NUMBER}/registrations/${TEST_REGISTRATION_NUMBER}/accreditations/${YEAR}/reports/monthly/${period}/submissions/1/resubmission-reasons`

describe('GET …/submissions/{submissionNumber}/resubmission-reasons (from real uploads)', () => {
  const { getServer } = setupAuthContext()

  beforeEach(() => {
    getServer().use(
      http.post(
        'http://localhost:3001/v1/organisations/:orgId/registrations/:regId/summary-logs/:summaryLogId/upload-completed',
        () => HttpResponse.json({ success: true }, { status: 200 })
      )
    )
  })

  const meta = createWasteBalanceMeta('REPROCESSOR_INPUT')

  const createUploadData = (rows) => ({
    RECEIVED_LOADS_FOR_REPROCESSING: {
      location: { sheet: 'Received', row: TABLE_HEADER_ROW, column: 'A' },
      headers: REPROCESSOR_RECEIVED_HEADERS,
      rows: rows.map((row, index) => ({
        rowNumber: FIRST_DATA_ROW + index,
        values: createReprocessorReceivedRowValues(row)
      }))
    }
  })

  const submit = (env, summaryLogId, data) =>
    submitted(env, YEAR, summaryLogId, { meta, data })

  const setUpClosedJanuary = async () => {
    const env = await setupWasteBalanceIntegrationEnvironment({
      processingType: 'reprocessor',
      organisationId: new ObjectId().toString(),
      registrationId: new ObjectId().toString()
    })
    await submit(
      env,
      'sl-first',
      createUploadData([
        { rowId: 1001, tonnageReceived: 100, yourReference: 'REF-ORIGINAL' }
      ])
    )
    await submitReport(env, JANUARY_MONTHLY)
    return env
  }

  const getReasons = (env, auth = asSupport()) =>
    env.server.inject({ method: 'GET', url: reasonsUrl(), ...auth })

  it('says which upload restated the closed period and which fields changed since the report was submitted', async () => {
    const env = await setUpClosedJanuary()
    await submit(
      env,
      'sl-restated',
      createUploadData([
        { rowId: 1001, tonnageReceived: 500, bailingWire: 'No' }
      ])
    )

    const response = await getReasons(env)

    expect(response.statusCode).toBe(StatusCodes.OK)
    expect(JSON.parse(response.payload)).toEqual({
      resubmittedAt: null,
      flaggedBecause: {
        closedPeriodRestated: {
          uploadedAt: expect.any(String),
          summaryLog: {
            summaryLogId: 'sl-restated',
            fileId: fileIdOf('sl-restated')
          }
        }
      },
      changesSinceSubmission: {
        reportSource: {
          summaryLogId: 'sl-first',
          fileId: fileIdOf('sl-first'),
          submittedAt: expect.any(String)
        },
        latest: {
          summaryLogId: 'sl-restated',
          fileId: fileIdOf('sl-restated'),
          submittedAt: expect.any(String)
        },
        changedFields: expect.arrayContaining([
          'recyclingActivity.totalTonnageReceived'
        ]),
        sections: {
          wasteReceived: [
            {
              rowId: '1001',
              wasteRecordType: 'received',
              change: 'changed',
              fields: [
                {
                  field: 'TONNAGE_RECEIVED_FOR_RECYCLING',
                  before: 100,
                  after: 500
                }
              ]
            }
          ]
        }
      }
    })
  })

  describe('waste received row differences', () => {
    const JANUARY = '2026-01-15T00:00:00.000Z'
    const FEBRUARY = '2026-02-15T00:00:00.000Z'
    const SUPPLIER = {
      supplierName: 'Supplier A',
      supplierAddress: '123 Street',
      supplierPostcode: 'AB1 2CD',
      supplierPhone: '0123456789',
      activitiesCarriedOutBySupplier: 'BAILING'
    }
    const row = (rowId, overrides = {}) => ({
      rowId,
      tonnageReceived: 10,
      dateReceived: JANUARY,
      ...SUPPLIER,
      ...overrides
    })

    const wasteReceivedAfter = async (firstRows, laterRows) => {
      const env = await setupWasteBalanceIntegrationEnvironment({
        processingType: 'reprocessor',
        organisationId: new ObjectId().toString(),
        registrationId: new ObjectId().toString()
      })
      await submit(env, 'sl-first', createUploadData(firstRows))
      await submitReport(env, JANUARY_MONTHLY)
      await submit(env, 'sl-later', createUploadData(laterRows))
      const response = await getReasons(env)
      expect(response.statusCode).toBe(StatusCodes.OK)
      return JSON.parse(response.payload).changesSinceSubmission.sections
        .wasteReceived
    }

    it('lists a changed row with only the counted field that differs', async () => {
      const rows = await wasteReceivedAfter(
        [row(1001)],
        [row(1001, { activitiesCarriedOutBySupplier: 'BALING' })]
      )

      expect(rows).toEqual([
        {
          rowId: '1001',
          wasteRecordType: 'received',
          change: 'changed',
          fields: [
            {
              field: 'ACTIVITIES_CARRIED_OUT_BY_SUPPLIER',
              before: 'BAILING',
              after: 'BALING'
            }
          ]
        }
      ])
    })

    it('does not list a row whose only edits are a supplier phone, capitals or spacing', async () => {
      const rows = await wasteReceivedAfter(
        [row(1001), row(1002), row(1003)],
        [
          row(1001, { supplierPhone: '09999999999' }),
          row(1002, { supplierName: '  SUPPLIER   a ' }),
          row(1003, { tonnageReceived: 11 })
        ]
      )

      expect(rows.map(({ rowId }) => rowId)).toEqual(['1003'])
    })

    it('lists a changed address by the row field that differs', async () => {
      const rows = await wasteReceivedAfter(
        [row(1001)],
        [row(1001, { supplierPostcode: 'ZZ9 9ZZ' })]
      )

      expect(rows[0].fields).toEqual([
        { field: 'SUPPLIER_POSTCODE', before: 'AB1 2CD', after: 'ZZ9 9ZZ' }
      ])
    })

    it('lists an added row with every counted field and no before value', async () => {
      const rows = await wasteReceivedAfter(
        [row(1001)],
        [row(1001), row(1002, { tonnageReceived: 7 })]
      )

      expect(rows).toEqual([
        {
          rowId: '1002',
          wasteRecordType: 'received',
          change: 'added',
          fields: [
            { field: 'SUPPLIER_NAME', before: null, after: 'Supplier A' },
            {
              field: 'ACTIVITIES_CARRIED_OUT_BY_SUPPLIER',
              before: null,
              after: 'BAILING'
            },
            { field: 'SUPPLIER_ADDRESS', before: null, after: '123 Street' },
            { field: 'SUPPLIER_POSTCODE', before: null, after: 'AB1 2CD' },
            {
              field: 'TONNAGE_RECEIVED_FOR_RECYCLING',
              before: null,
              after: 7
            }
          ]
        }
      ])
    })

    it('lists a row re-dated into the period as moved in, with its date', async () => {
      const rows = await wasteReceivedAfter(
        [row(1001), row(1002, { dateReceived: FEBRUARY })],
        [row(1001), row(1002, { dateReceived: JANUARY })]
      )

      expect(rows).toEqual([
        {
          rowId: '1002',
          wasteRecordType: 'received',
          change: 'movedIn',
          fields: [
            {
              field: 'DATE_RECEIVED_FOR_REPROCESSING',
              before: FEBRUARY,
              after: JANUARY
            }
          ]
        }
      ])
    })

    it('lists a row re-dated out of the period as moved out, with its other changed fields', async () => {
      const rows = await wasteReceivedAfter(
        [row(1001), row(1002)],
        [
          row(1001),
          row(1002, { dateReceived: FEBRUARY, supplierName: 'Supplier B' })
        ]
      )

      expect(rows).toMatchObject([
        {
          rowId: '1002',
          change: 'movedOut',
          fields: [
            {
              field: 'DATE_RECEIVED_FOR_REPROCESSING',
              before: JANUARY,
              after: FEBRUARY
            },
            {
              field: 'SUPPLIER_NAME',
              before: 'Supplier A',
              after: 'Supplier B'
            }
          ]
        }
      ])
    })

    it('orders rows by row id', async () => {
      const rows = await wasteReceivedAfter(
        [row(1002), row(1010)],
        [row(1002, { tonnageReceived: 11 }), row(1010, { tonnageReceived: 11 })]
      )

      expect(rows.map(({ rowId }) => rowId)).toEqual(['1002', '1010'])
    })
  })

  it('reports the latest submitted summary log, not the upload that flagged the report', async () => {
    const env = await setUpClosedJanuary()
    await submit(
      env,
      'sl-restated',
      createUploadData([
        { rowId: 1001, tonnageReceived: 500, bailingWire: 'No' }
      ])
    )
    await submit(
      env,
      'sl-later',
      createUploadData([
        { rowId: 1001, tonnageReceived: 500, bailingWire: 'No' }
      ])
    )

    const body = JSON.parse((await getReasons(env)).payload)

    expect(body.flaggedBecause.closedPeriodRestated.summaryLog).toEqual({
      summaryLogId: 'sl-restated',
      fileId: fileIdOf('sl-restated')
    })
    expect(body.changesSinceSubmission.latest).toMatchObject({
      summaryLogId: 'sl-later',
      fileId: fileIdOf('sl-later')
    })
  })

  describe('a submission that has since been resubmitted', () => {
    const REQUESTED_BY = {
      id: 'u2',
      name: 'Asked Operator',
      position: 'Director'
    }

    /** Moves the clock a minute on, so what follows happens strictly later. */
    const aMinuteLater = () => {
      vi.setSystemTime(new Date(Date.now() + 60_000))
    }

    afterEach(() => {
      vi.useRealTimers()
    })

    const resubmitJanuary = (env) => submitReport(env, JANUARY_MONTHLY, 2)

    const requestResubmission = async (env) => {
      await env.reportsRepository.markSubmittedReportRequiringResubmissionByOperator(
        {
          ...env.reportKey,
          ...JANUARY_MONTHLY,
          submissionNumber: 1,
          requestedBy: REQUESTED_BY,
          requestedAt: new Date().toISOString()
        }
      )
      await env.server.laggingStores.settled()
    }

    it('compares against the upload that restated the period, not uploads after the resubmission', async () => {
      const env = await setUpClosedJanuary()
      await submit(
        env,
        'sl-restated',
        createUploadData([{ rowId: 1001, tonnageReceived: 500 }])
      )
      await resubmitJanuary(env)
      await submit(
        env,
        'sl-after-resubmission',
        createUploadData([{ rowId: 1001, tonnageReceived: 700 }])
      )

      const body = JSON.parse((await getReasons(env)).payload)

      expect(body.resubmittedAt).toStrictEqual(expect.any(String))
      expect(body.changesSinceSubmission.latest).toMatchObject({
        summaryLogId: 'sl-restated',
        fileId: fileIdOf('sl-restated')
      })
      expect(body.changesSinceSubmission.sections.wasteReceived).toMatchObject([
        {
          rowId: '1001',
          fields: [
            {
              field: 'TONNAGE_RECEIVED_FOR_RECYCLING',
              before: 100,
              after: 500
            }
          ]
        }
      ])
    })

    it('compares an operator request against the summary log submitted last before the request', async () => {
      const env = await setUpClosedJanuary()
      await submit(
        env,
        'sl-before-request',
        createUploadData([
          { rowId: 1001, tonnageReceived: 100, yourReference: 'REF-ORIGINAL' }
        ])
      )
      aMinuteLater()
      await requestResubmission(env)
      aMinuteLater()
      await resubmitJanuary(env)
      await submit(
        env,
        'sl-after-resubmission',
        createUploadData([{ rowId: 1001, tonnageReceived: 700 }])
      )

      const body = JSON.parse((await getReasons(env)).payload)

      expect(body.changesSinceSubmission.latest).toMatchObject({
        summaryLogId: 'sl-before-request',
        fileId: fileIdOf('sl-before-request')
      })
      expect(body.changesSinceSubmission.changedFields).toEqual([])
    })

    it('compares a report flagged for both reasons against the restating upload that followed the request', async () => {
      const env = await setUpClosedJanuary()
      aMinuteLater()
      await requestResubmission(env)
      aMinuteLater()
      await submit(
        env,
        'sl-restated',
        createUploadData([{ rowId: 1001, tonnageReceived: 500 }])
      )
      await resubmitJanuary(env)
      await submit(
        env,
        'sl-after-resubmission',
        createUploadData([{ rowId: 1001, tonnageReceived: 700 }])
      )

      const body = JSON.parse((await getReasons(env)).payload)

      expect(Object.keys(body.flaggedBecause).sort()).toEqual([
        'closedPeriodRestated',
        'operatorRequested'
      ])
      expect(body.changesSinceSubmission.latest).toMatchObject({
        summaryLogId: 'sl-restated',
        fileId: fileIdOf('sl-restated')
      })
    })
  })

  it('answers 404 for a submitted report no upload has flagged', async () => {
    const env = await setUpClosedJanuary()

    const response = await getReasons(env)

    expect(response.statusCode).toBe(StatusCodes.NOT_FOUND)
  })

  it('answers 404 for a submission that does not exist', async () => {
    const env = await setUpClosedJanuary()

    const response = await env.server.inject({
      method: 'GET',
      url: reasonsUrl().replace('/submissions/1/', '/submissions/9/'),
      ...asSupport()
    })

    expect(response.statusCode).toBe(StatusCodes.NOT_FOUND)
  })
})
