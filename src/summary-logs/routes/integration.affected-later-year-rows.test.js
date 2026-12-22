import assert from 'node:assert/strict'
import { StatusCodes } from 'http-status-codes'
import { http, HttpResponse } from 'msw'

import { summaryLogMetrics } from '#summary-logs/application/metrics.js'
import { toYear } from '#common/helpers/dates/year.js'
import { toSummaryLogId } from '#summary-logs/domain/ids.js'
import { PROCESSING_TYPES } from '#summary-logs/domain/meta-fields.js'
import { SUMMARY_LOG_STATUS } from '#summary-logs/domain/status.js'
import {
  WASTE_RECORD_TYPE,
  summaryLogRowStatesForLedger
} from '#waste-records/index.js'
import { setupAuthContext } from '#vite/helpers/setup-auth-mocking.js'

import {
  accredited2026Log,
  accredited2026LogOf,
  accredited2027Log,
  allowFutureDates,
  asOperator,
  buildGetUrl,
  createReprocessorSentOnRowValues,
  createWasteBalanceMeta,
  fileIdOf,
  getWasteBalance,
  ledgerIdOf,
  linkedRow,
  openNextYear,
  pollForValidation,
  PREVIOUS_YEAR_ACCREDITATION_NUMBER,
  PREVIOUS_YEAR_ROW_ID,
  REPROCESSOR_SENT_ON_HEADERS,
  registeredOnly2026Log,
  registeredOnly2027Log,
  setupRegisteredOnlyWith2026Row,
  setupWasteBalanceIntegrationEnvironment,
  submitAndWait,
  submitted,
  uploadAndValidate
} from './integration-test-helpers.js'
import { setTheClockBeforeThe2026AccreditedDeadline } from './clock-test-helpers.js'
import { latestSubmittedSummaryLog } from '#waste-balances/index.js'

/** @import { Year } from '#common/helpers/dates/year.js' */

const PREVIOUS_YEAR = toYear(2026)
const YEAR = toYear(2027)

const CORRECTED = { supplierName: 'Supplier B' }

const upload = async (env, year, summaryLogId, parsed) =>
  uploadAndValidate(
    env,
    { summaryLogId, fileId: fileIdOf(summaryLogId), year },
    parsed
  )

/** @param {Record<string, unknown>} row */
const sentOnLoads = (row) => ({
  SENT_ON_LOADS: {
    location: { sheet: 'Sent on', row: 7, column: 'A' },
    headers: REPROCESSOR_SENT_ON_HEADERS,
    rows: [
      {
        rowNumber: 8,
        values: createReprocessorSentOnRowValues({
          dateLeft: '2026-12-15T00:00:00.000Z',
          ...row
        })
      }
    ]
  }
})

/**
 * @param {Year} year
 * @param {Array<{ rowId: string, link: string }>} rows
 */
const affected = (year, rows) => ({
  year,
  count: rows.length,
  rows: rows.map(({ rowId, link }) => ({
    wasteRecordType: WASTE_RECORD_TYPE.EXPORTED,
    rowId,
    link: { rowId: link }
  }))
})

/** Everything in 2027 a 2026 upload must leave alone. */
const the2027State = async (env) => ({
  rows: await summaryLogRowStatesForLedger({
    ...ledgerIdOf(env),
    ledgerRepository: env.ledgerRepository,
    latestSubmittedSummaryLog,
    summaryLogRowStatesRepository: env.summaryLogRowStatesRepository
  }),
  balance: await getWasteBalance(env),
  reports: await env.reportsRepository.findAllPeriodicReports()
})

/**
 * Fails every 2027 row-state read until restored.
 *
 * @param {{ summaryLogRowStatesRepository: import('#waste-records/index.js').SummaryLogRowStatesRepository }} env
 */
const failing2027RowStateReads = (env) => {
  const repository = env.summaryLogRowStatesRepository
  const read = repository.findWasteRecordStatesForSummaryLog.bind(repository)
  return vi
    .spyOn(repository, 'findWasteRecordStatesForSummaryLog')
    .mockImplementation(async (...args) => {
      const [ledgerId] = args
      if (ledgerId.year === YEAR) {
        throw new Error('row states unavailable')
      }
      return read(...args)
    })
}

describe('2027 rows a corrected 2026 summary log affects', () => {
  beforeEach(setTheClockBeforeThe2026AccreditedDeadline)

  const { getServer } = setupAuthContext()

  beforeEach(() => {
    getServer().use(
      http.post(
        'http://localhost:3001/v1/organisations/:orgId/registrations/:regId/summary-logs/:summaryLogId/upload-completed',
        () => HttpResponse.json({ success: true }, { status: 200 })
      )
    )
  })

  describe('an accredited exporter, under a different accreditation number in each year', () => {
    /** @param {Parameters<typeof setupWasteBalanceIntegrationEnvironment>[0]} [options] */
    const setup = async (options = {}) => {
      openNextYear()
      allowFutureDates()
      return setupWasteBalanceIntegrationEnvironment({
        processingType: 'exporter',
        year: YEAR,
        previousYearAccreditationNumber: PREVIOUS_YEAR_ACCREDITATION_NUMBER,
        ...options
      })
    }

    const with2027RowLinkedTo1500 = async () => {
      const env = await setup()
      await submitted(
        env,
        PREVIOUS_YEAR,
        'log-2026',
        accredited2026LogOf([{ rowId: PREVIOUS_YEAR_ROW_ID }, { rowId: 1501 }])
      )
      await submitted(
        env,
        YEAR,
        'log-2027',
        accredited2027Log([linkedRow(), { rowId: 1002 }])
      )
      return env
    }

    it('lists the 2027 row linked to a corrected 2026 row, and changes nothing in 2027', async () => {
      const env = await with2027RowLinkedTo1500()
      const before = await the2027State(env)

      const validated = await upload(
        env,
        PREVIOUS_YEAR,
        'log-2026-corrected',
        accredited2026LogOf([
          { rowId: PREVIOUS_YEAR_ROW_ID, ...CORRECTED },
          { rowId: 1501 }
        ])
      )

      expect(validated.status).toBe(SUMMARY_LOG_STATUS.VALIDATED)
      expect(validated.affectedLaterYearRows).toEqual(
        affected(YEAR, [{ rowId: '1001', link: '1500' }])
      )
      expect(await the2027State(env)).toEqual(before)
    })

    it('lists neither a corrected 2026 row no 2027 row links to nor a linked 2026 row left as it was', async () => {
      const env = await with2027RowLinkedTo1500()

      const validated = await upload(
        env,
        PREVIOUS_YEAR,
        'log-2026-corrected',
        accredited2026LogOf([
          { rowId: PREVIOUS_YEAR_ROW_ID },
          { rowId: 1501, ...CORRECTED }
        ])
      )

      expect(validated.affectedLaterYearRows).toEqual(affected(YEAR, []))
    })

    it('records the 2027 rows a corrected 2026 upload affects, and no linked rows for 2026', async () => {
      const env = await with2027RowLinkedTo1500()
      const recordAffectedLaterYearRows = vi.spyOn(
        summaryLogMetrics,
        'recordAffectedLaterYearRows'
      )
      const recordLinkedRows = vi.spyOn(summaryLogMetrics, 'recordLinkedRows')

      await upload(
        env,
        PREVIOUS_YEAR,
        'log-2026-corrected',
        accredited2026LogOf([
          { rowId: PREVIOUS_YEAR_ROW_ID, ...CORRECTED },
          { rowId: 1501 }
        ])
      )

      expect(recordAffectedLaterYearRows).toHaveBeenCalledExactlyOnceWith(
        { processingType: PROCESSING_TYPES.EXPORTER },
        1
      )
      expect(recordLinkedRows).not.toHaveBeenCalled()
    })

    it('records no affected 2027 rows when the correction leaves the linked 2026 row as it was', async () => {
      const env = await with2027RowLinkedTo1500()
      const recordAffectedLaterYearRows = vi.spyOn(
        summaryLogMetrics,
        'recordAffectedLaterYearRows'
      )

      await upload(
        env,
        PREVIOUS_YEAR,
        'log-2026-corrected',
        accredited2026LogOf([
          { rowId: PREVIOUS_YEAR_ROW_ID },
          { rowId: 1501, ...CORRECTED }
        ])
      )

      expect(recordAffectedLaterYearRows).not.toHaveBeenCalled()
    })

    it('lists nothing when no 2027 log has been submitted', async () => {
      const env = await setup()
      await submitted(env, PREVIOUS_YEAR, 'log-2026', accredited2026Log())

      const validated = await upload(
        env,
        PREVIOUS_YEAR,
        'log-2026-corrected',
        accredited2026Log(CORRECTED)
      )

      expect(validated.affectedLaterYearRows).toEqual(affected(YEAR, []))
    })

    it('lists nothing when the linked 2027 log has been validated but not submitted', async () => {
      const env = await setup()
      await submitted(env, PREVIOUS_YEAR, 'log-2026', accredited2026Log())
      const unsubmitted = await upload(
        env,
        YEAR,
        'log-2027',
        accredited2027Log([linkedRow()])
      )
      expect(unsubmitted.status).toBe(SUMMARY_LOG_STATUS.VALIDATED)

      const validated = await upload(
        env,
        PREVIOUS_YEAR,
        'log-2026-corrected',
        accredited2026Log(CORRECTED)
      )

      expect(validated.affectedLaterYearRows).toEqual(affected(YEAR, []))
    })

    it('does not match a 2027 row to a corrected 2026 row with the same row ID in another table', async () => {
      const env = await setup()
      await submitted(
        env,
        PREVIOUS_YEAR,
        'log-2026',
        accredited2026LogOf([{ rowId: 4500 }], sentOnLoads({ rowId: 4500 }))
      )
      await submitted(
        env,
        YEAR,
        'log-2027',
        accredited2027Log([linkedRow({ previousYearRowId: 4500 })])
      )

      const validated = await upload(
        env,
        PREVIOUS_YEAR,
        'log-2026-corrected',
        accredited2026LogOf(
          [{ rowId: 4500 }],
          sentOnLoads({ rowId: 4500, tonnageSent: 90 })
        )
      )

      expect(validated.affectedLaterYearRows).toEqual(affected(YEAR, []))
    })

    it('still returns the list once the corrected 2026 log is submitted', async () => {
      const env = await with2027RowLinkedTo1500()
      await upload(
        env,
        PREVIOUS_YEAR,
        'log-2026-corrected',
        accredited2026LogOf([
          { rowId: PREVIOUS_YEAR_ROW_ID, ...CORRECTED },
          { rowId: 1501 }
        ])
      )

      expect((await submitAndWait(env, 'log-2026-corrected')).status).toBe(
        SUMMARY_LOG_STATUS.SUBMITTED
      )
      const response = await env.server.inject({
        method: 'GET',
        url: buildGetUrl('log-2026-corrected'),
        ...asOperator()
      })

      expect(response.statusCode).toBe(StatusCodes.OK)
      expect(JSON.parse(response.payload).affectedLaterYearRows).toEqual(
        affected(YEAR, [{ rowId: '1001', link: '1500' }])
      )
    })

    it('leaves the corrected 2026 log validating for a retry when the 2027 rows cannot be read', async () => {
      const env = await with2027RowLinkedTo1500()
      const failing = failing2027RowStateReads(env)

      await upload(
        env,
        PREVIOUS_YEAR,
        'log-2026-corrected',
        accredited2026LogOf([
          { rowId: PREVIOUS_YEAR_ROW_ID, ...CORRECTED },
          { rowId: 1501 }
        ])
      )

      const afterFailure = await env.summaryLogsRepository.findById(
        toSummaryLogId('log-2026-corrected')
      )
      assert(afterFailure)
      expect(afterFailure.summaryLog.status).toBe(SUMMARY_LOG_STATUS.VALIDATING)

      failing.mockRestore()
      // As the queue would on redelivery.
      await env.redeliverValidation(toSummaryLogId('log-2026-corrected'))
      await pollForValidation(env.server, 'log-2026-corrected')

      const response = await env.server.inject({
        method: 'GET',
        url: buildGetUrl('log-2026-corrected'),
        ...asOperator()
      })
      expect(JSON.parse(response.payload).affectedLaterYearRows).toEqual(
        affected(YEAR, [{ rowId: '1001', link: '1500' }])
      )
    })

    it('does not look for later-year rows for a 2027 log', async () => {
      const env = await with2027RowLinkedTo1500()

      const validated = await upload(
        env,
        YEAR,
        'log-2027-corrected',
        accredited2027Log([linkedRow({ exportTonnage: 90 }), { rowId: 1002 }])
      )

      expect(validated.status).toBe(SUMMARY_LOG_STATUS.VALIDATED)
      expect(validated).not.toHaveProperty('affectedLaterYearRows')
    })
  })

  describe('an accredited exporter not accredited in 2027', () => {
    it('lists nothing', async () => {
      allowFutureDates()
      const env = await setupWasteBalanceIntegrationEnvironment({
        processingType: 'exporter',
        year: PREVIOUS_YEAR
      })
      const accreditedFor2026Only = (row) => ({
        ...accredited2026Log(row),
        meta: createWasteBalanceMeta('EXPORTER')
      })
      await submitted(env, PREVIOUS_YEAR, 'log-2026', accreditedFor2026Only())

      const validated = await upload(
        env,
        PREVIOUS_YEAR,
        'log-2026-corrected',
        accreditedFor2026Only(CORRECTED)
      )

      expect(validated.affectedLaterYearRows).toEqual(affected(YEAR, []))
    })
  })

  describe('a registered-only exporter', () => {
    it('lists the 2027 row linked to a corrected 2026 row', async () => {
      const env = await setupRegisteredOnlyWith2026Row()
      await submitted(env, YEAR, 'log-2027', registeredOnly2027Log())

      const validated = await upload(
        env,
        PREVIOUS_YEAR,
        'log-2026-corrected',
        registeredOnly2026Log({ CONTAINER_NUMBER: 'CONT-NEW' })
      )

      expect(validated.affectedLaterYearRows).toEqual(
        affected(YEAR, [{ rowId: '2002', link: '2001' }])
      )
    })

    it('lists nothing when no 2027 log has been submitted', async () => {
      const env = await setupRegisteredOnlyWith2026Row()

      const validated = await upload(
        env,
        PREVIOUS_YEAR,
        'log-2026-corrected',
        registeredOnly2026Log({ CONTAINER_NUMBER: 'CONT-NEW' })
      )

      expect(validated.affectedLaterYearRows).toEqual(affected(YEAR, []))
    })
  })
})
