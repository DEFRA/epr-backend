import { StatusCodes } from 'http-status-codes'
import { http, HttpResponse } from 'msw'

import { summaryLogMetrics } from '#summary-logs/application/metrics.js'
import { aggregateTonnageByMaterial } from '#application/tonnage-monitoring/aggregate-tonnage.js'
import { VALIDATION_CODE } from '#common/enums/validation.js'
import { toYearMonth, yearOf } from '#common/helpers/dates/year-month.js'
import { toYear } from '#common/helpers/dates/year.js'
import { MATERIAL } from '#domain/organisations/model.js'
import { toAccreditationNumber } from '#domain/organisations/numbers.js'
import { toSummaryLogFileId } from '#summary-logs/domain/ids.js'
import { PROCESSING_TYPES } from '#summary-logs/domain/meta-fields.js'
import { SUMMARY_LOG_STATUS } from '#summary-logs/domain/status.js'
import { aggregateWasteBalanceTable } from '#market-insights/application/waste-balance-table.js'
import { asOperator } from '#test/inject-auth.js'
import { DATABASE_NAME, it as mongoIt } from '#vite/fixtures/mongo-client.js'
import { setupAuthContext } from '#vite/helpers/setup-auth-mocking.js'
import { createMongoLedgerRepository } from '#waste-balances/repository/ledger-mongodb.js'
import {
  createMongoSummaryLogRowStatesRepository,
  createMongoTonnageQuery
} from '#waste-records/test-support.js'

import {
  accredited2026Log,
  accredited2027Log,
  allowFutureDates,
  createWasteBalanceMeta,
  creditedMonths,
  EXPORTED_IN_JANUARY_2027,
  exportedWasteRecords,
  fileIdOf,
  getWasteBalance,
  ledgerIdOf,
  linkedRow,
  openNextYear,
  PREVIOUS_YEAR_ACCREDITATION_NUMBER,
  registeredOnly2027Log,
  setupRegisteredOnlyWith2026Row,
  setupWasteBalanceIntegrationEnvironment,
  submitAndWait,
  submitted,
  submittedWhileOpen,
  uploadAndValidate,
  uploadOn
} from './integration-test-helpers.js'

const PREVIOUS_YEAR = toYear(2026)
const CURRENT_YEAR = toYear(2027)

const EXPORTED_IN_DECEMBER_2026 = {
  ...EXPORTED_IN_JANUARY_2027,
  exportTonnage: 25,
  exportDate: '2026-12-28',
  dateReceivedByOsr: null
}

const RECEIVED_OVERSEAS_IN_2027 = {
  exportTonnage: null,
  exportDate: null,
  dateReceivedByOsr: '2027-01-06'
}

const upload = async (env, year, summaryLogId, parsed) =>
  uploadAndValidate(
    env,
    { summaryLogId, fileId: fileIdOf(summaryLogId), year },
    parsed
  )

const beforeThe2026CorrectionDeadline = () => {
  uploadOn('2027-01-10T09:00:00.000Z')
}

/** Until then, a 2027 row may not carry a 2026 date it was not linked to. */
const afterThe2026CorrectionDeadline = () => {
  uploadOn('2027-03-15T10:00:00.000Z')
}

const afterJanuary2027 = () => {
  uploadOn('2027-02-15T10:00:00.000Z')
}

/**
 * Each exported row's ID and waste balance cells, read through the
 * registration's waste-records export.
 *
 * @param {Awaited<ReturnType<typeof setupWasteBalanceIntegrationEnvironment>>} env
 * @param {import('#common/helpers/dates/year.js').Year} year
 */
const exportedBalanceCells = async (env, year) => {
  const { header, rows } = await exportedWasteRecords(env, year)
  const columns = [
    'Row ID',
    'Included in Waste Balance',
    'Waste Balance Tonnage',
    'Waste Balance Exclusion Reason'
  ].map((name) => header.indexOf(name))
  return rows.map((cells) => columns.map((column) => cells[column]))
}

/**
 * @param {Awaited<ReturnType<typeof setupWasteBalanceIntegrationEnvironment>>} env
 * @param {import('#common/helpers/dates/year.js').Year} year
 * @param {number} month
 */
const monthlyReport = async (env, year, month) => {
  const response = await env.server.inject({
    method: 'GET',
    url: `/organisations/${env.organisationNumber}/registrations/${env.registrationNumber}/accreditations/${year}/reports/monthly/${month}/submissions/1`,
    ...asOperator()
  })
  expect(response.statusCode).toBe(StatusCodes.OK)
  const { recyclingActivity, exportActivity } = JSON.parse(response.payload)
  return {
    received: recyclingActivity.totalTonnageReceived,
    exported: exportActivity.totalTonnageExported
  }
}

/**
 * @param {import('mongodb').Db} db
 * @param {Awaited<ReturnType<typeof setupWasteBalanceIntegrationEnvironment>>} env
 * @param {import('#common/helpers/dates/year.js').Year} year
 */
const tonnageMonitoring = (db, env, year) =>
  aggregateTonnageByMaterial(
    createMongoTonnageQuery(db).findRegistrationTonnages,
    env.ledgerRepository,
    env.organisationReadRepository,
    year
  )

/** @param {Awaited<ReturnType<typeof tonnageMonitoring>>} report */
const paperExportedInDecember = (report) =>
  report.materials
    .find(
      ({ material, type }) => material === MATERIAL.PAPER && type === 'Exporter'
    )
    ?.months.find(({ month }) => month === 'Dec')

/** @param {import('mongodb').Db} db */
const mongoRepositories = async (db) => ({
  ledgerRepository: (await createMongoLedgerRepository(db))(),
  summaryLogRowStatesRepository: (
    await createMongoSummaryLogRowStatesRepository(db)
  )()
})

const storedRow = async (env, ledgerId, summaryLogId, rowId) => {
  const rows =
    await env.summaryLogRowStatesRepository.findWasteRecordStatesForSummaryLog(
      ledgerId,
      toSummaryLogFileId(fileIdOf(summaryLogId))
    )
  return rows.find((row) => row.rowId === rowId)
}

/**
 * @template {{ year: import('#common/helpers/dates/year.js').Year }} Env
 * @param {Env} env
 * @returns {Env}
 */
const previousYearOf = (env) => ({
  ...env,
  year: PREVIOUS_YEAR,
  accreditationNumber: PREVIOUS_YEAR_ACCREDITATION_NUMBER
})

const previousYearRowStateId = async (env, summaryLogId) => {
  const [state] =
    await env.summaryLogRowStatesRepository.findRowStatesForSummaryLogFile(
      env.organisationNumber,
      env.registrationNumber,
      toSummaryLogFileId(fileIdOf(summaryLogId))
    )
  return state.id
}

describe('2027 rows linked to a 2026 row', () => {
  const { getServer } = setupAuthContext()

  beforeEach(() => {
    getServer().use(
      http.post(
        'http://localhost:3001/v1/organisations/:orgId/registrations/:regId/summary-logs/:summaryLogId/upload-completed',
        () => HttpResponse.json({ success: true }, { status: 200 })
      )
    )
  })

  describe('an accredited exporter accredited in both years', () => {
    /** @param {Parameters<typeof setupWasteBalanceIntegrationEnvironment>[0]} [repositories] */
    const setup = async (repositories = {}) => {
      openNextYear()
      allowFutureDates()
      return setupWasteBalanceIntegrationEnvironment({
        processingType: 'exporter',
        year: CURRENT_YEAR,
        previousYearAccreditationNumber: PREVIOUS_YEAR_ACCREDITATION_NUMBER,
        ...repositories
      })
    }

    it('fills in the receipt from the 2026 row, keeps the supplied export and credits the 2027 balance', async () => {
      const env = await setup()
      await submitted(env, PREVIOUS_YEAR, 'log-2026', accredited2026Log())

      await submitted(
        env,
        CURRENT_YEAR,
        'log-2027',
        accredited2027Log([linkedRow()])
      )

      expect(await storedRow(env, ledgerIdOf(env), 'log-2027', '1001')).toEqual(
        expect.objectContaining({
          data: expect.objectContaining({
            PREVIOUS_YEAR_ROW_ID: 1500,
            DATE_RECEIVED_FOR_EXPORT: '2026-12-10T00:00:00.000Z',
            NET_WEIGHT: 850,
            TONNAGE_RECEIVED_FOR_EXPORT: 850,
            SUPPLIER_NAME: 'Supplier A',
            DATE_OF_EXPORT: '2027-01-20',
            TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED: 100
          }),
          link: {
            year: PREVIOUS_YEAR,
            rowId: '1500',
            rowStateId: await previousYearRowStateId(env, 'log-2026'),
            suppliedFields: expect.arrayContaining([
              'DATE_OF_EXPORT',
              'TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED'
            ])
          },
          classification: expect.objectContaining({
            outcome: 'INCLUDED',
            transactionAmount: 100
          })
        })
      )
      expect((await getWasteBalance(env)).amount).toBe(100)
    })

    it('accepts a 2026 reference over the 2027 character limit that the linked row takes from the 2026 row', async () => {
      const env = await setup()
      await submitted(
        env,
        PREVIOUS_YEAR,
        'log-2026',
        accredited2026Log({ yourReference: 'PO-2026-000123456789-A' })
      )

      const validated = await upload(
        env,
        CURRENT_YEAR,
        'log-2027',
        accredited2027Log([linkedRow({ yourReference: null })])
      )

      expect(validated.status).toBe(SUMMARY_LOG_STATUS.VALIDATED)
    })

    it('rejects a container number over the 2027 character limit that the linked row supplies', async () => {
      const env = await setup()
      await submitted(env, PREVIOUS_YEAR, 'log-2026', accredited2026Log())
      const containerNumber = 'MSKU-1234567-2027-0001'

      const validated = await upload(
        env,
        CURRENT_YEAR,
        'log-2027',
        accredited2027Log([linkedRow({ containerNumber })])
      )

      expect(validated.status).toBe(SUMMARY_LOG_STATUS.INVALID)
      expect(validated.validation.failures).toContainEqual(
        expect.objectContaining({
          code: 'VALUE_OUT_OF_RANGE',
          location: expect.objectContaining({ header: 'CONTAINER_NUMBER' }),
          actual: containerNumber
        })
      )
    })

    it('reports a load received in December 2026 in that month and its January 2027 export in January 2027', async () => {
      afterJanuary2027()
      const env = await setup()
      await submitted(env, PREVIOUS_YEAR, 'log-2026', accredited2026Log())
      await submitted(
        env,
        CURRENT_YEAR,
        'log-2027',
        accredited2027Log([linkedRow()])
      )

      expect(await monthlyReport(env, PREVIOUS_YEAR, 12)).toEqual({
        received: 850,
        exported: 0
      })
      expect(await monthlyReport(env, CURRENT_YEAR, 1)).toEqual({
        received: 0,
        exported: 100
      })
      expect((await getWasteBalance(env)).amount).toBe(100)
    })

    it('fills in a December 2026 export left blank on the 2027 row and credits it to the 2027 balance only', async () => {
      const env = await setup()
      await submitted(
        env,
        PREVIOUS_YEAR,
        'log-2026',
        accredited2026Log(EXPORTED_IN_DECEMBER_2026)
      )

      await submitted(
        env,
        CURRENT_YEAR,
        'log-2027',
        accredited2027Log([linkedRow(RECEIVED_OVERSEAS_IN_2027)])
      )

      const row = await storedRow(env, ledgerIdOf(env), 'log-2027', '1001')
      expect(row?.data).toEqual(
        expect.objectContaining({
          DATE_OF_EXPORT: '2026-12-28',
          TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED: 25
        })
      )
      expect(row?.classification).toEqual(
        expect.objectContaining({ outcome: 'INCLUDED', transactionAmount: 25 })
      )
      expect((await getWasteBalance(env)).amount).toBe(25)
      expect((await getWasteBalance(previousYearOf(env))).amount).toBe(0)
    })

    it('does not credit a load exported in December 2026 and refused on a linked 2027 row, uploaded once 2026 has closed', async () => {
      afterThe2026CorrectionDeadline()
      const env = await setup()
      await submittedWhileOpen(
        env,
        PREVIOUS_YEAR,
        'log-2026',
        accredited2026Log({
          ...EXPORTED_IN_DECEMBER_2026,
          wasteRefused: null,
          wasteStopped: null
        })
      )

      await submitted(
        env,
        CURRENT_YEAR,
        'log-2027',
        accredited2027Log([
          linkedRow({
            ...RECEIVED_OVERSEAS_IN_2027,
            wasteRefused: 'Yes',
            wasteStopped: 'No'
          })
        ])
      )

      expect(
        (await storedRow(env, ledgerIdOf(env), 'log-2027', '1001'))
          ?.classification
      ).toEqual(
        expect.objectContaining({
          outcome: 'EXCLUDED',
          reasons: [{ code: 'WASTE_REFUSED' }]
        })
      )
      expect((await getWasteBalance(env)).amount).toBe(0)
    })

    it('does not credit a linked row exported on a day the 2026 accreditation was suspended', async () => {
      const env = await setup({
        previousYearAccreditationSuspendedOn: '2026-12-20'
      })
      await submitted(
        env,
        PREVIOUS_YEAR,
        'log-2026',
        accredited2026Log(EXPORTED_IN_DECEMBER_2026)
      )

      await submitted(
        env,
        CURRENT_YEAR,
        'log-2027',
        accredited2027Log([linkedRow(RECEIVED_OVERSEAS_IN_2027)])
      )

      expect(
        (await storedRow(env, ledgerIdOf(env), 'log-2027', '1001'))
          ?.classification
      ).toEqual(
        expect.objectContaining({
          outcome: 'IGNORED',
          reasons: [{ code: 'OUTSIDE_ACCREDITATION_PERIOD' }]
        })
      )
      expect((await getWasteBalance(env)).amount).toBe(0)
    })

    it('does not credit a linked row exported before the 2026 accreditation started', async () => {
      const env = await setup({
        previousYearAccreditationValidFrom: '2026-12-29'
      })
      await submitted(
        env,
        PREVIOUS_YEAR,
        'log-2026',
        accredited2026Log(EXPORTED_IN_DECEMBER_2026)
      )

      await submitted(
        env,
        CURRENT_YEAR,
        'log-2027',
        accredited2027Log([linkedRow(RECEIVED_OVERSEAS_IN_2027)])
      )

      expect(
        (await storedRow(env, ledgerIdOf(env), 'log-2027', '1001'))
          ?.classification
      ).toEqual(
        expect.objectContaining({
          outcome: 'IGNORED',
          reasons: [{ code: 'OUTSIDE_ACCREDITATION_PERIOD' }]
        })
      )
      expect((await getWasteBalance(env)).amount).toBe(0)
    })

    it('credits an unlinked 2027 row, uploaded once 2026 has closed, exported on a live day of the 2026 accreditation', async () => {
      afterThe2026CorrectionDeadline()
      const env = await setup()

      await submitted(
        env,
        CURRENT_YEAR,
        'log-2027',
        accredited2027Log([
          { rowId: 1001, exportDate: '2026-12-28', exportTonnage: 100 }
        ])
      )

      expect((await getWasteBalance(env)).amount).toBe(100)
    })

    describe('a load exported in December 2026 and received overseas in 2027, read again by', () => {
      /** @param {Parameters<typeof setup>[0]} [repositories] */
      const submittedAcrossTheYearEnd = async (repositories) => {
        const env = await setup(repositories)
        await submitted(
          env,
          PREVIOUS_YEAR,
          'log-2026',
          accredited2026Log(EXPORTED_IN_DECEMBER_2026)
        )
        await submitted(
          env,
          CURRENT_YEAR,
          'log-2027',
          accredited2027Log([linkedRow(RECEIVED_OVERSEAS_IN_2027)])
        )
        return env
      }

      it('the waste records export, as counting towards 2027 and not 2026', async () => {
        const env = await submittedAcrossTheYearEnd()

        expect(await exportedBalanceCells(env, CURRENT_YEAR)).toEqual([
          ['1001', 'true', '25', '']
        ])
        expect(await exportedBalanceCells(env, PREVIOUS_YEAR)).toEqual([
          ['1500', 'false', '', 'MISSING_REQUIRED_FIELD: DATE_RECEIVED_BY_OSR']
        ])
      })

      it('the market insights waste balance, once, in January 2027', async () => {
        const env = await submittedAcrossTheYearEnd()

        /** @param {import('#common/helpers/dates/year-month.js').YearMonth} month */
        const publishedExporterCredit = async (month) => {
          const table = await aggregateWasteBalanceTable({
            ledgerRepository: env.ledgerRepository,
            summaryLogRowStatesRepository: env.summaryLogRowStatesRepository,
            organisationReadRepository: env.organisationReadRepository,
            reportsRepository: env.reportsRepository,
            logger: env.logger,
            year: yearOf(month),
            months: [month],
            now: new Date('2027-02-01T00:00:00.000Z')
          })
          const { totalCredited, eligibleForWasteBalance } =
            table.data.months[month].figures.paper.exporter
          return { totalCredited, eligibleForWasteBalance }
        }

        expect(await publishedExporterCredit(toYearMonth('2027-01'))).toEqual({
          totalCredited: 25,
          eligibleForWasteBalance: 25
        })
        expect(await publishedExporterCredit(toYearMonth('2026-12'))).toEqual({
          totalCredited: 0,
          eligibleForWasteBalance: 0
        })
      })

      it('the credited tonnage report, once', async () => {
        const env = await submittedAcrossTheYearEnd()

        const credited = await creditedMonths(
          env,
          new Date('2027-02-01T00:00:00.000Z')
        )

        expect(
          credited.map(({ month, accreditation, tonnage }) => ({
            month,
            accreditationNumber: accreditation.accreditationNumber,
            totalCredited: tonnage.totalCredited,
            eligibleForWasteBalance: tonnage.eligibleForWasteBalance
          }))
        ).toEqual([
          {
            month: '2027-01',
            accreditationNumber: env.accreditationNumber,
            totalCredited: 25,
            eligibleForWasteBalance: 25
          }
        ])
      })

      it('the monthly report, as exported in December 2026 and not January 2027', async () => {
        afterJanuary2027()
        const env = await submittedAcrossTheYearEnd()

        expect(await monthlyReport(env, PREVIOUS_YEAR, 12)).toEqual({
          received: 850,
          exported: 25
        })
        expect(await monthlyReport(env, CURRENT_YEAR, 1)).toEqual({
          received: 0,
          exported: 0
        })
      })

      mongoIt(
        'tonnage monitoring, once, in December 2026',
        async ({ mongoClient }) => {
          const db = mongoClient.db(DATABASE_NAME)
          const env = await submittedAcrossTheYearEnd(
            await mongoRepositories(db)
          )

          const report2026 = await tonnageMonitoring(db, env, PREVIOUS_YEAR)
          expect(paperExportedInDecember(report2026)).toEqual({
            month: 'Dec',
            tonnage: 25
          })
          expect(report2026.total).toBe(25)
          expect((await tonnageMonitoring(db, env, CURRENT_YEAR)).total).toBe(0)
        }
      )
    })

    it('fills in from the submitted 2026 log, not a later 2026 upload that was never submitted', async () => {
      const env = await setup()
      await submitted(
        env,
        PREVIOUS_YEAR,
        'log-2026',
        accredited2026Log(EXPORTED_IN_DECEMBER_2026)
      )
      const unsubmitted = await upload(
        env,
        PREVIOUS_YEAR,
        'log-2026-unsubmitted',
        accredited2026Log({ ...EXPORTED_IN_DECEMBER_2026, exportTonnage: 30 })
      )
      expect(unsubmitted.status).toBe(SUMMARY_LOG_STATUS.VALIDATED)

      await submitted(
        env,
        CURRENT_YEAR,
        'log-2027',
        accredited2027Log([linkedRow(RECEIVED_OVERSEAS_IN_2027)])
      )

      expect(
        (await storedRow(env, ledgerIdOf(env), 'log-2027', '1001'))?.data
          .TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED
      ).toBe(25)
      expect((await getWasteBalance(env)).amount).toBe(25)
    })

    it('fills in an export column left blank on the 2027 row from the 2026 row', async () => {
      const env = await setup()
      await submitted(
        env,
        PREVIOUS_YEAR,
        'log-2026',
        accredited2026Log({ containerNumber: 'CONT-2026' })
      )

      await submitted(
        env,
        CURRENT_YEAR,
        'log-2027',
        accredited2027Log([linkedRow({ containerNumber: null })])
      )

      const row = await storedRow(env, ledgerIdOf(env), 'log-2027', '1001')
      expect(row?.data.CONTAINER_NUMBER).toBe('CONT-2026')
      expect(row?.link?.suppliedFields).not.toContain('CONTAINER_NUMBER')
    })

    it('ignores a value typed in a receipt column on the 2027 row once 2026 has closed, and uses the 2026 value', async () => {
      const env = await setup()
      await submitted(env, PREVIOUS_YEAR, 'log-2026', accredited2026Log())
      afterThe2026CorrectionDeadline()

      await submitted(
        env,
        CURRENT_YEAR,
        'log-2027',
        accredited2027Log([
          linkedRow({
            dateReceived: '2027-01-02',
            grossWeight: 600,
            tareWeight: 50,
            palletWeight: 50,
            netWeight: 500,
            nonTargetWeight: 0,
            recyclablePropPct: 1,
            tonnageReceived: 500
          })
        ])
      )

      expect(
        (await storedRow(env, ledgerIdOf(env), 'log-2027', '1001'))?.data
      ).toEqual(
        expect.objectContaining({
          DATE_RECEIVED_FOR_EXPORT: '2026-12-10T00:00:00.000Z',
          NET_WEIGHT: 850,
          TONNAGE_RECEIVED_FOR_EXPORT: 850
        })
      )
    })

    it('rejects a receipt value the 2027 row gives differently from the 2026 row, on its cell, while 2026 can still be corrected', async () => {
      beforeThe2026CorrectionDeadline()
      const env = await setup()
      await submitted(env, PREVIOUS_YEAR, 'log-2026', accredited2026Log())

      const validated = await upload(
        env,
        CURRENT_YEAR,
        'log-2027',
        accredited2027Log([
          linkedRow({ dateReceived: '2027-01-02', grossWeight: 600 })
        ])
      )

      expect(validated.status).toBe(SUMMARY_LOG_STATUS.INVALID)
      expect(validated.validation.failures).toStrictEqual(
        ['DATE_RECEIVED_FOR_EXPORT', 'GROSS_WEIGHT'].map((header) =>
          expect.objectContaining({
            errorCode: 'PREVIOUS_YEAR_ROW_VALUE_DIFFERS',
            previousYearRowId: '1500',
            deadline: '2027-02-27',
            location: expect.objectContaining({ header, rowId: '1001' })
          })
        )
      )
    })

    it('accepts a linked row whose export tonnage repeats the 2026 value to two decimal places', async () => {
      beforeThe2026CorrectionDeadline()
      const env = await setup()
      await submitted(
        env,
        PREVIOUS_YEAR,
        'log-2026',
        accredited2026Log({
          ...EXPORTED_IN_DECEMBER_2026,
          exportTonnage: 25.004
        })
      )

      const validated = await upload(
        env,
        CURRENT_YEAR,
        'log-2027',
        accredited2027Log([
          linkedRow({ ...EXPORTED_IN_DECEMBER_2026, exportTonnage: 25 })
        ])
      )

      expect(validated.status).toBe(SUMMARY_LOG_STATUS.VALIDATED)
    })

    describe('metrics', () => {
      it('records the linked rows of a 2027 upload, and no rejection when they pass', async () => {
        const recordLinkedRows = vi.spyOn(summaryLogMetrics, 'recordLinkedRows')
        const recordRejectedLinkedRows = vi.spyOn(
          summaryLogMetrics,
          'recordRejectedLinkedRows'
        )
        const env = await setup()
        await submitted(env, PREVIOUS_YEAR, 'log-2026', accredited2026Log())

        await upload(
          env,
          CURRENT_YEAR,
          'log-2027',
          accredited2027Log([linkedRow(), { rowId: 1002 }])
        )

        expect(recordLinkedRows).toHaveBeenCalledExactlyOnceWith(
          { processingType: PROCESSING_TYPES.EXPORTER },
          1
        )
        expect(recordRejectedLinkedRows).not.toHaveBeenCalled()
      })

      it('records a linked row rejected for giving different values once under that error code', async () => {
        beforeThe2026CorrectionDeadline()
        const recordRejectedLinkedRows = vi.spyOn(
          summaryLogMetrics,
          'recordRejectedLinkedRows'
        )
        const env = await setup()
        await submitted(env, PREVIOUS_YEAR, 'log-2026', accredited2026Log())

        await upload(
          env,
          CURRENT_YEAR,
          'log-2027',
          accredited2027Log([
            linkedRow({ dateReceived: '2027-01-02', grossWeight: 600 })
          ])
        )

        expect(recordRejectedLinkedRows).toHaveBeenCalledExactlyOnceWith(
          {
            processingType: PROCESSING_TYPES.EXPORTER,
            errorCode: VALIDATION_CODE.PREVIOUS_YEAR_ROW_VALUE_DIFFERS
          },
          1
        )
      })
    })

    it('rejects a linked row that records a load exported in December 2026 as refused, on that cell, while 2026 can still be corrected', async () => {
      beforeThe2026CorrectionDeadline()
      const env = await setup()
      await submitted(
        env,
        PREVIOUS_YEAR,
        'log-2026',
        accredited2026Log(EXPORTED_IN_DECEMBER_2026)
      )

      const validated = await upload(
        env,
        CURRENT_YEAR,
        'log-2027',
        accredited2027Log([
          linkedRow({
            ...EXPORTED_IN_DECEMBER_2026,
            wasteRefused: 'Yes',
            dateRepatriated: '2027-01-15'
          })
        ])
      )

      expect(validated.status).toBe(SUMMARY_LOG_STATUS.INVALID)
      expect(validated.validation.failures).toStrictEqual([
        expect.objectContaining({
          errorCode: 'PREVIOUS_YEAR_ROW_MISSING_REFUSED_OR_STOPPED',
          actual: 'Yes',
          previousYearRowId: '1500',
          deadline: '2027-02-27',
          affectedReport: { year: 2026, cadence: 'monthly', period: 12 },
          location: expect.objectContaining({
            header: 'WAS_THE_WASTE_REFUSED',
            rowId: '1001'
          })
        })
      ])
      expect(
        await storedRow(env, ledgerIdOf(env), 'log-2027', '1001')
      ).toBeUndefined()
    })

    it('rejects a 2026 refused load given as not refused on the linked row, on that cell, while 2026 can still be corrected', async () => {
      beforeThe2026CorrectionDeadline()
      const env = await setup()
      await submitted(
        env,
        PREVIOUS_YEAR,
        'log-2026',
        accredited2026Log({ ...EXPORTED_IN_DECEMBER_2026, wasteRefused: 'Yes' })
      )

      const validated = await upload(
        env,
        CURRENT_YEAR,
        'log-2027',
        accredited2027Log([
          linkedRow({
            ...EXPORTED_IN_DECEMBER_2026,
            wasteRefused: 'No',
            dateReceivedByOsr: '2027-01-25'
          })
        ])
      )

      expect(validated.status).toBe(SUMMARY_LOG_STATUS.INVALID)
      expect(validated.validation.failures).toStrictEqual([
        expect.objectContaining({
          errorCode: 'PREVIOUS_YEAR_ROW_VALUE_DIFFERS',
          actual: 'No',
          location: expect.objectContaining({
            header: 'WAS_THE_WASTE_REFUSED',
            rowId: '1001'
          })
        })
      ])
    })

    describe('a received date on a linked row whose 2026 row is refused', () => {
      /**
       * @param {Record<string, unknown>} [row]
       * @param {Record<string, unknown>} [previousYearAnswers]
       */
      const uploadReceivedIn2027 = async (
        row = {},
        previousYearAnswers = { wasteRefused: 'Yes' }
      ) => {
        const env = await setup()
        await submittedWhileOpen(
          env,
          PREVIOUS_YEAR,
          'log-2026',
          accredited2026Log({
            ...EXPORTED_IN_DECEMBER_2026,
            ...previousYearAnswers
          })
        )
        return upload(
          env,
          CURRENT_YEAR,
          'log-2027',
          accredited2027Log([
            linkedRow({
              ...RECEIVED_OVERSEAS_IN_2027,
              wasteRefused: null,
              wasteStopped: null,
              ...row
            })
          ])
        )
      }

      /** @param {string} errorCode */
      const onTheReceivedDate = (errorCode) => [
        expect.objectContaining({
          errorCode,
          actual: '2027-01-06',
          previousYearRowId: '1500',
          location: expect.objectContaining({
            header: 'DATE_RECEIVED_BY_OSR',
            rowId: '1001'
          })
        })
      ]

      it('rejects it on that cell while 2026 can still be corrected', async () => {
        beforeThe2026CorrectionDeadline()

        const validated = await uploadReceivedIn2027()

        expect(validated.status).toBe(SUMMARY_LOG_STATUS.INVALID)
        expect(validated.validation.failures).toStrictEqual(
          onTheReceivedDate('PREVIOUS_YEAR_ROW_REFUSED')
        )
      })

      it('rejects it on that cell once 2026 has closed', async () => {
        afterThe2026CorrectionDeadline()

        const validated = await uploadReceivedIn2027()

        expect(validated.status).toBe(SUMMARY_LOG_STATUS.INVALID)
        expect(validated.validation.failures).toStrictEqual(
          onTheReceivedDate('PREVIOUS_YEAR_ROW_REFUSED_CLOSED')
        )
      })

      it('accepts it once 2026 has closed, when the linked row answers No', async () => {
        afterThe2026CorrectionDeadline()

        const validated = await uploadReceivedIn2027({
          wasteRefused: 'No'
        })

        expect(validated.status).toBe(SUMMARY_LOG_STATUS.VALIDATED)
      })

      it('accepts it when the 2026 row is stopped, not refused', async () => {
        beforeThe2026CorrectionDeadline()

        const validated = await uploadReceivedIn2027(
          {},
          { wasteStopped: 'Yes' }
        )

        expect(validated.status).toBe(SUMMARY_LOG_STATUS.VALIDATED)
      })
    })

    it('rejects a 2026 export date supplied on a linked row while 2026 can still be corrected', async () => {
      beforeThe2026CorrectionDeadline()
      const env = await setup()
      await submitted(env, PREVIOUS_YEAR, 'log-2026', accredited2026Log())

      const validated = await upload(
        env,
        CURRENT_YEAR,
        'log-2027',
        accredited2027Log([linkedRow({ exportDate: '2026-12-28' })])
      )

      expect(validated.status).toBe(SUMMARY_LOG_STATUS.INVALID)
      expect(validated.validation.failures).toStrictEqual([
        expect.objectContaining({
          errorCode: 'DATE_BEFORE_SUMMARY_LOG_YEAR',
          actual: '2026-12-28',
          location: expect.objectContaining({
            header: 'DATE_OF_EXPORT',
            rowId: '1001'
          })
        })
      ])
    })

    it.each([
      ['as text', '2026-12-28'],
      ['as a date cell', new Date('2026-12-28T00:00:00.000Z')]
    ])(
      'accepts a 2026 export date supplied on a linked row that repeats the 2026 row, stored %s',
      async (_, exportDate) => {
        beforeThe2026CorrectionDeadline()
        const env = await setup()
        await submitted(
          env,
          PREVIOUS_YEAR,
          'log-2026',
          accredited2026Log({
            ...EXPORTED_IN_JANUARY_2027,
            exportDate,
            dateReceivedByOsr: null
          })
        )

        const validated = await upload(
          env,
          CURRENT_YEAR,
          'log-2027',
          accredited2027Log([linkedRow({ exportDate: '2026-12-28' })])
        )

        expect(validated.status).toBe(SUMMARY_LOG_STATUS.VALIDATED)
      }
    )

    it('completes a 2026 row whose refused and stopped were left on Choose option with a supplied No', async () => {
      const env = await setup()
      await submitted(
        env,
        PREVIOUS_YEAR,
        'log-2026',
        accredited2026Log({
          wasteRefused: 'Choose option',
          wasteStopped: 'Choose option'
        })
      )

      await submitted(
        env,
        CURRENT_YEAR,
        'log-2027',
        accredited2027Log([linkedRow()])
      )

      const row = await storedRow(env, ledgerIdOf(env), 'log-2027', '1001')
      expect(row?.data).toEqual(
        expect.objectContaining({
          WAS_THE_WASTE_REFUSED: 'No',
          WAS_THE_WASTE_STOPPED: 'No'
        })
      )
      expect(row?.link?.suppliedFields).toEqual(
        expect.arrayContaining([
          'WAS_THE_WASTE_REFUSED',
          'WAS_THE_WASTE_STOPPED'
        ])
      )
    })

    it('passes a linked row whose 2026 tonnage was entered to more than two decimal places and credits it', async () => {
      const env = await setup()
      await submitted(
        env,
        PREVIOUS_YEAR,
        'log-2026',
        accredited2026Log({
          grossWeight: 12.123,
          tareWeight: 1,
          palletWeight: 1,
          netWeight: 10.123,
          recyclablePropMethod: 'Actual weight (100%)',
          nonTargetWeight: 0,
          recyclablePropPct: 0.37,
          tonnageReceived: 3.74551
        })
      )

      const validated = await upload(
        env,
        CURRENT_YEAR,
        'log-2027',
        accredited2027Log([linkedRow({ exportTonnage: 3.7 })])
      )

      expect(validated.status).toBe(SUMMARY_LOG_STATUS.VALIDATED)
      expect((await submitAndWait(env, 'log-2027')).status).toBe(
        SUMMARY_LOG_STATUS.SUBMITTED
      )
      expect((await getWasteBalance(env)).amount).toBe(3.7)
    })

    it('rejects a row whose previous-year row ID names no 2026 row, on that cell', async () => {
      const env = await setup()
      await submitted(env, PREVIOUS_YEAR, 'log-2026', accredited2026Log())

      const validated = await upload(
        env,
        CURRENT_YEAR,
        'log-2027',
        accredited2027Log([
          { rowId: 1001, previousYearRowId: 1999, exportTonnage: 100 }
        ])
      )

      expect(validated.status).toBe(SUMMARY_LOG_STATUS.INVALID)
      expect(validated.validation.failures).toStrictEqual([
        {
          code: 'PREVIOUS_YEAR_LINK',
          errorCode: 'PREVIOUS_YEAR_ROW_NOT_FOUND',
          actual: 1999,
          expected: 2026,
          location: expect.objectContaining({
            sheet: 'Exported (sections 1, 2 and 3)',
            table: 'RECEIVED_LOADS_FOR_EXPORT',
            row: 8,
            rowId: '1001',
            header: 'PREVIOUS_YEAR_ROW_ID'
          })
        }
      ])
      expect(
        await storedRow(env, ledgerIdOf(env), 'log-2027', '1001')
      ).toBeUndefined()
    })

    it('rejects every linked row when no 2026 log was submitted', async () => {
      const env = await setup()

      const validated = await upload(
        env,
        CURRENT_YEAR,
        'log-2027',
        accredited2027Log([
          linkedRow(),
          linkedRow({ rowId: 1002, previousYearRowId: 1501 })
        ])
      )

      expect(validated.status).toBe(SUMMARY_LOG_STATUS.INVALID)
      expect(
        validated.validation.failures.map(({ errorCode, location }) => [
          errorCode,
          location.rowId
        ])
      ).toStrictEqual([
        ['PREVIOUS_YEAR_ROW_NOT_FOUND', '1001'],
        ['PREVIOUS_YEAR_ROW_NOT_FOUND', '1002']
      ])
    })

    it('rejects a second 2027 row linking the same 2026 row, on its previous-year row ID, naming the first', async () => {
      const env = await setup()
      await submitted(env, PREVIOUS_YEAR, 'log-2026', accredited2026Log())

      const validated = await upload(
        env,
        CURRENT_YEAR,
        'log-2027',
        accredited2027Log([linkedRow(), linkedRow({ rowId: 1002 })])
      )

      expect(validated.status).toBe(SUMMARY_LOG_STATUS.INVALID)
      expect(validated.validation.failures).toStrictEqual([
        {
          code: 'PREVIOUS_YEAR_LINK',
          errorCode: 'PREVIOUS_YEAR_ROW_ALREADY_LINKED',
          actual: 1500,
          expected: 2026,
          previousYearRowId: '1500',
          alreadyLinkedRowId: '1001',
          location: expect.objectContaining({
            sheet: 'Exported (sections 1, 2 and 3)',
            table: 'RECEIVED_LOADS_FOR_EXPORT',
            row: 9,
            rowId: '1002',
            header: 'PREVIOUS_YEAR_ROW_ID'
          })
        }
      ])
      expect(
        await storedRow(env, ledgerIdOf(env), 'log-2027', '1002')
      ).toBeUndefined()
    })

    it('rejects a new row linking a 2026 row a submitted 2027 row already links, even placed above it', async () => {
      const env = await setup()
      await submitted(env, PREVIOUS_YEAR, 'log-2026', accredited2026Log())
      await submitted(
        env,
        CURRENT_YEAR,
        'log-2027',
        accredited2027Log([linkedRow()])
      )

      const validated = await upload(
        env,
        CURRENT_YEAR,
        'log-2027-resubmitted',
        accredited2027Log([linkedRow({ rowId: 1002 }), linkedRow()])
      )

      expect(validated.status).toBe(SUMMARY_LOG_STATUS.INVALID)
      expect(
        validated.validation.failures.map(
          ({ errorCode, location, alreadyLinkedRowId }) => [
            errorCode,
            location.rowId,
            alreadyLinkedRowId
          ]
        )
      ).toStrictEqual([['PREVIOUS_YEAR_ROW_ALREADY_LINKED', '1002', '1001']])
    })

    it('rejects a link to a 2026 load received overseas, on its received date left blank', async () => {
      const env = await setup()
      await submitted(
        env,
        PREVIOUS_YEAR,
        'log-2026',
        accredited2026Log({
          ...EXPORTED_IN_DECEMBER_2026,
          dateReceivedByOsr: '2026-12-30'
        })
      )

      const validated = await upload(
        env,
        CURRENT_YEAR,
        'log-2027',
        accredited2027Log([
          linkedRow({
            exportTonnage: null,
            exportDate: null,
            dateReceivedByOsr: null
          })
        ])
      )

      expect(validated.status).toBe(SUMMARY_LOG_STATUS.INVALID)
      expect(validated.validation.failures).toStrictEqual([
        {
          code: 'PREVIOUS_YEAR_LINK',
          errorCode: 'PREVIOUS_YEAR_ROW_RECEIVED_BY_OSR',
          actual: null,
          expected: 2026,
          previousYearRowId: '1500',
          location: expect.objectContaining({
            rowId: '1001',
            header: 'DATE_RECEIVED_BY_OSR'
          })
        }
      ])
      expect(
        await storedRow(env, ledgerIdOf(env), 'log-2027', '1001')
      ).toBeUndefined()
    })

    it('rejects a link to a 2026 load refused and repatriated, on its repatriation date', async () => {
      const env = await setup()
      await submitted(
        env,
        PREVIOUS_YEAR,
        'log-2026',
        accredited2026Log({
          ...EXPORTED_IN_DECEMBER_2026,
          wasteRefused: 'Yes',
          dateRepatriated: '2026-12-31'
        })
      )

      const validated = await upload(
        env,
        CURRENT_YEAR,
        'log-2027',
        accredited2027Log([
          linkedRow({
            exportTonnage: null,
            exportDate: null,
            dateReceivedByOsr: null,
            wasteRefused: null,
            wasteStopped: null
          })
        ])
      )

      expect(validated.status).toBe(SUMMARY_LOG_STATUS.INVALID)
      expect(validated.validation.failures).toStrictEqual([
        expect.objectContaining({
          errorCode: 'PREVIOUS_YEAR_ROW_REPATRIATED',
          previousYearRowId: '1500',
          location: expect.objectContaining({
            header: 'DATE_THE_REFUSED_STOPPED_WASTE_REPATRIATED'
          })
        })
      ])
    })

    describe('a link to a 2026 row with no EWC code', () => {
      /** @param {string} uploadedAt */
      const uploadLinkedOn = async (uploadedAt) => {
        uploadOn(uploadedAt)
        const env = await setup()
        await submittedWhileOpen(
          env,
          PREVIOUS_YEAR,
          'log-2026',
          accredited2026Log({ ewcCode: null })
        )
        const validated = await upload(
          env,
          CURRENT_YEAR,
          'log-2027',
          accredited2027Log([linkedRow()])
        )
        return { env, validated }
      }

      it('is rejected on its EWC code until 27 February 2027, with nothing stored', async () => {
        const { env, validated } = await uploadLinkedOn(
          '2027-02-27T23:59:59.000Z'
        )

        expect(validated.status).toBe(SUMMARY_LOG_STATUS.INVALID)
        expect(validated.validation.failures).toStrictEqual([
          {
            code: 'PREVIOUS_YEAR_LINK',
            errorCode: 'PREVIOUS_YEAR_ROW_MISSING_DATA',
            actual: null,
            expected: 2026,
            previousYearRowId: '1500',
            deadline: '2027-02-27',
            location: expect.objectContaining({
              sheet: 'Exported (sections 1, 2 and 3)',
              table: 'RECEIVED_LOADS_FOR_EXPORT',
              row: 8,
              rowId: '1001',
              header: 'EWC_CODE'
            })
          }
        ])
        expect(
          await storedRow(env, ledgerIdOf(env), 'log-2027', '1001')
        ).toBeUndefined()
      })

      it('is accepted from 28 February 2027', async () => {
        const { validated } = await uploadLinkedOn('2027-02-28T00:00:00.000Z')

        expect(validated.status).toBe(SUMMARY_LOG_STATUS.VALIDATED)
      })
    })

    describe('supplier details the 2027 row gives where the 2026 row has none', () => {
      /**
       * @param {string} uploadedAt
       * @param {Record<string, string | null>} previousYearSupplier
       * @param {Record<string, string>} supplier
       */
      const uploadLinkedOn = async (
        uploadedAt,
        previousYearSupplier,
        supplier
      ) => {
        uploadOn(uploadedAt)
        const env = await setup()
        await submittedWhileOpen(
          env,
          PREVIOUS_YEAR,
          'log-2026',
          accredited2026Log(previousYearSupplier)
        )
        const validated = await upload(
          env,
          CURRENT_YEAR,
          'log-2027',
          accredited2027Log([linkedRow(supplier)])
        )
        return { env, validated }
      }

      /**
       * @param {string} header
       * @param {string} actual
       */
      const missingDataOn = (header, actual) => ({
        code: 'PREVIOUS_YEAR_LINK',
        errorCode: 'PREVIOUS_YEAR_ROW_MISSING_DATA',
        actual,
        expected: 2026,
        previousYearRowId: '1500',
        deadline: '2027-02-27',
        location: expect.objectContaining({
          sheet: 'Exported (sections 1, 2 and 3)',
          table: 'RECEIVED_LOADS_FOR_EXPORT',
          row: 8,
          rowId: '1001',
          header
        })
      })

      it.each([
        { key: 'supplierName', header: 'SUPPLIER_NAME', value: 'Supplier Co' },
        {
          key: 'supplierAddress',
          header: 'SUPPLIER_ADDRESS',
          value: '1 Supplier Street'
        },
        {
          key: 'supplierPostcode',
          header: 'SUPPLIER_POSTCODE',
          value: 'SU1 2PP'
        },
        {
          key: 'supplierEmail',
          header: 'SUPPLIER_EMAIL',
          value: 'supplier@example.com'
        },
        {
          key: 'supplierPhone',
          header: 'SUPPLIER_PHONE_NUMBER',
          value: '0123456789'
        },
        {
          key: 'activitiesCarriedOutBySupplier',
          header: 'ACTIVITIES_CARRIED_OUT_BY_SUPPLIER',
          value: 'Baling'
        }
      ])(
        'rejects $header until 27 February 2027, with nothing stored',
        async ({ key, header, value }) => {
          const { env, validated } = await uploadLinkedOn(
            '2027-02-27T23:59:59.000Z',
            { [key]: null },
            { [key]: value }
          )

          expect(validated.status).toBe(SUMMARY_LOG_STATUS.INVALID)
          expect(validated.validation.failures).toStrictEqual([
            missingDataOn(header, value)
          ])
          expect(
            await storedRow(env, ledgerIdOf(env), 'log-2027', '1001')
          ).toBeUndefined()
        }
      )

      it('rejects each supplier detail the 2027 row gives on its own cell', async () => {
        const { validated } = await uploadLinkedOn(
          '2027-02-27T23:59:59.000Z',
          { supplierName: null, supplierPostcode: null },
          { supplierName: 'Supplier Co', supplierPostcode: 'SU1 2PP' }
        )

        expect(validated.validation.failures).toStrictEqual([
          missingDataOn('SUPPLIER_NAME', 'Supplier Co'),
          missingDataOn('SUPPLIER_POSTCODE', 'SU1 2PP')
        ])
      })

      it('accepts a supplier name the 2027 row gives from 28 February 2027, keeping the 2026 blank', async () => {
        uploadOn('2027-02-28T00:00:00.000Z')
        const env = await setup()
        await submittedWhileOpen(
          env,
          PREVIOUS_YEAR,
          'log-2026',
          accredited2026Log({ supplierName: null })
        )

        await submitted(
          env,
          CURRENT_YEAR,
          'log-2027',
          accredited2027Log([linkedRow({ supplierName: 'Supplier Co' })])
        )

        expect(
          (await storedRow(env, ledgerIdOf(env), 'log-2027', '1001'))?.data
        ).toEqual(expect.objectContaining({ SUPPLIER_NAME: null }))
      })
    })

    it('rejects a link to a 2026 load exported with no overseas reprocessor, on its OSR ID, even when the 2027 row gives one', async () => {
      const env = await setup()
      await submitted(
        env,
        PREVIOUS_YEAR,
        'log-2026',
        accredited2026Log({ ...EXPORTED_IN_DECEMBER_2026, osrId: null })
      )

      const validated = await upload(
        env,
        CURRENT_YEAR,
        'log-2027',
        accredited2027Log([
          linkedRow({ exportTonnage: null, exportDate: null, osrId: 100 })
        ])
      )

      expect(validated.status).toBe(SUMMARY_LOG_STATUS.INVALID)
      expect(validated.validation.failures).toStrictEqual([
        expect.objectContaining({
          errorCode: 'PREVIOUS_YEAR_ROW_MISSING_DATA',
          actual: 100,
          previousYearRowId: '1500',
          location: expect.objectContaining({
            rowId: '1001',
            header: 'OSR_ID'
          })
        })
      ])
    })

    it('rejects a link to a 2026 load with a tonnage exported but no date, on its date of export, when the 2027 row gives the date', async () => {
      beforeThe2026CorrectionDeadline()
      const env = await setup()
      await submitted(
        env,
        PREVIOUS_YEAR,
        'log-2026',
        accredited2026Log({ exportTonnage: 25 })
      )

      const validated = await upload(
        env,
        CURRENT_YEAR,
        'log-2027',
        accredited2027Log([linkedRow()])
      )

      expect(validated.status).toBe(SUMMARY_LOG_STATUS.INVALID)
      expect(
        validated.validation.failures.map(
          ({ errorCode, previousYearRowId, deadline, location }) => ({
            errorCode,
            previousYearRowId,
            deadline,
            header: location.header
          })
        )
      ).toStrictEqual([
        {
          errorCode: 'PREVIOUS_YEAR_ROW_EXPORTED_WITHOUT_DATE',
          previousYearRowId: '1500',
          deadline: '2027-02-27',
          header: 'DATE_OF_EXPORT'
        },
        {
          errorCode: 'PREVIOUS_YEAR_ROW_MISSING_DATA',
          previousYearRowId: '1500',
          deadline: '2027-02-27',
          header: 'BASEL_EXPORT_CODE'
        }
      ])
      expect(
        await storedRow(env, ledgerIdOf(env), 'log-2027', '1001')
      ).toBeUndefined()
    })

    it('rejects a row that names a 2026 row but has no row ID', async () => {
      const env = await setup()
      await submitted(env, PREVIOUS_YEAR, 'log-2026', accredited2026Log())

      const validated = await upload(
        env,
        CURRENT_YEAR,
        'log-2027',
        accredited2027Log([linkedRow({ rowId: null })])
      )

      expect(validated.status).toBe(SUMMARY_LOG_STATUS.INVALID)
      expect(validated.validation.failures).toStrictEqual([
        expect.objectContaining({
          code: 'FIELD_REQUIRED',
          location: expect.objectContaining({ header: 'ROW_ID' })
        })
      ])
    })

    it('checks the tonnage of a row whose link names no 2026 row exactly, as typed', async () => {
      const env = await setup()
      await submitted(env, PREVIOUS_YEAR, 'log-2026', accredited2026Log())

      const validated = await upload(
        env,
        CURRENT_YEAR,
        'log-2027',
        accredited2027Log([
          { rowId: 1001, previousYearRowId: 1999, tonnageReceived: 850.01 }
        ])
      )

      expect(validated.status).toBe(SUMMARY_LOG_STATUS.INVALID)
      expect(validated.validation.failures).toContainEqual(
        expect.objectContaining({ code: 'CALCULATED_VALUE_MISMATCH' })
      )
    })

    it('keeps a 2026 PRN on a linked row whose PRN column is left on its No default', async () => {
      const env = await setup()
      await submitted(
        env,
        PREVIOUS_YEAR,
        'log-2026',
        accredited2026Log({ prnIssued: 'Yes' })
      )

      await submitted(
        env,
        CURRENT_YEAR,
        'log-2027',
        accredited2027Log([linkedRow()])
      )

      expect(
        (await storedRow(env, ledgerIdOf(env), 'log-2027', '1001'))
          ?.classification
      ).toEqual(
        expect.objectContaining({
          outcome: 'EXCLUDED',
          reasons: [{ code: 'PRN_ISSUED' }]
        })
      )
      expect((await getWasteBalance(env)).amount).toBe(0)
    })

    describe('a weighbridge ticket the 2027 row gives', () => {
      /**
       * @param {string | null} previousYearWeighbridgeTicket
       */
      const setupWith2026WeighbridgeTicket = async (
        previousYearWeighbridgeTicket
      ) => {
        const env = await setup()
        await submittedWhileOpen(
          env,
          PREVIOUS_YEAR,
          'log-2026',
          accredited2026Log({
            weighbridgeTicket: previousYearWeighbridgeTicket
          })
        )
        return env
      }

      const linkedWithWeighbridgeTicket = accredited2027Log([
        linkedRow({ weighbridgeTicket: 'WB2027' })
      ])

      it('keeps a weighbridge ticket the 2027 row gives where the 2026 row has none', async () => {
        beforeThe2026CorrectionDeadline()
        const env = await setupWith2026WeighbridgeTicket(null)

        await submitted(
          env,
          CURRENT_YEAR,
          'log-2027',
          linkedWithWeighbridgeTicket
        )

        const row = await storedRow(env, ledgerIdOf(env), 'log-2027', '1001')
        expect(row?.data.WEIGHBRIDGE_TICKET).toBe('WB2027')
        expect(row?.link?.suppliedFields).toContain('WEIGHBRIDGE_TICKET')
      })

      it('rejects a weighbridge ticket the 2027 row gives differently from the 2026 row, until 27 February 2027', async () => {
        beforeThe2026CorrectionDeadline()
        const env = await setupWith2026WeighbridgeTicket('WB123')

        const validated = await upload(
          env,
          CURRENT_YEAR,
          'log-2027',
          linkedWithWeighbridgeTicket
        )

        expect(validated.status).toBe(SUMMARY_LOG_STATUS.INVALID)
        expect(validated.validation.failures).toStrictEqual([
          expect.objectContaining({
            errorCode: 'PREVIOUS_YEAR_ROW_VALUE_DIFFERS',
            actual: 'WB2027',
            expected: 2026,
            previousYearRowId: '1500',
            deadline: '2027-02-27',
            location: expect.objectContaining({
              rowId: '1001',
              header: 'WEIGHBRIDGE_TICKET'
            })
          })
        ])
      })

      it('uses a weighbridge ticket the 2027 row gives differently from the 2026 row, once 2026 has closed', async () => {
        afterThe2026CorrectionDeadline()
        const env = await setupWith2026WeighbridgeTicket('WB123')

        await submitted(
          env,
          CURRENT_YEAR,
          'log-2027',
          linkedWithWeighbridgeTicket
        )

        expect(
          (await storedRow(env, ledgerIdOf(env), 'log-2027', '1001'))?.data
            .WEIGHBRIDGE_TICKET
        ).toBe('WB2027')
      })
    })

    it('keeps a DWT supply ID the 2027 row gives, which the 2026 template has no column for', async () => {
      beforeThe2026CorrectionDeadline()
      const env = await setup()
      await submitted(env, PREVIOUS_YEAR, 'log-2026', accredited2026Log())

      await submitted(
        env,
        CURRENT_YEAR,
        'log-2027',
        accredited2027Log([linkedRow({ dwtSupplyId: 'DWT-2026-00054321' })])
      )

      const row = await storedRow(env, ledgerIdOf(env), 'log-2027', '1001')
      expect(row?.data.DWT_SUPPLY_ID).toBe('DWT-2026-00054321')
      expect(row?.link?.suppliedFields).toContain('DWT_SUPPLY_ID')
    })
  })

  describe('an accredited exporter also accredited in 2025, on the 2026 template', () => {
    it('does not credit a 2026 row exported in 2025, at submission or in the waste records export', async () => {
      const env = await setupWasteBalanceIntegrationEnvironment({
        processingType: 'exporter',
        year: PREVIOUS_YEAR,
        previousYearAccreditationNumber: toAccreditationNumber('ACC-121')
      })

      await submitted(env, PREVIOUS_YEAR, 'log-2026', {
        meta: createWasteBalanceMeta('EXPORTER'),
        data: accredited2026Log({
          ...EXPORTED_IN_JANUARY_2027,
          dateReceived: '2025-12-10T00:00:00.000Z',
          exportDate: '2025-12-28',
          dateReceivedByOsr: '2026-01-06'
        }).data
      })

      expect(
        (await storedRow(env, ledgerIdOf(env), 'log-2026', '1500'))
          ?.classification.reasons
      ).toEqual([{ code: 'OUTSIDE_ACCREDITATION_PERIOD' }])
      expect(await exportedBalanceCells(env, PREVIOUS_YEAR)).toEqual([
        ['1500', 'false', '', 'OUTSIDE_ACCREDITATION_PERIOD']
      ])
    })
  })

  describe('an accredited exporter accredited only in 2027', () => {
    it('does not credit a 2027 row, uploaded once 2026 has closed, exported in 2026', async () => {
      afterThe2026CorrectionDeadline()
      openNextYear()
      allowFutureDates()
      const env = await setupWasteBalanceIntegrationEnvironment({
        processingType: 'exporter',
        year: CURRENT_YEAR
      })

      await submitted(
        env,
        CURRENT_YEAR,
        'log-2027',
        accredited2027Log([
          { rowId: 1001, exportDate: '2026-12-28', exportTonnage: 100 }
        ])
      )

      expect(
        (await storedRow(env, ledgerIdOf(env), 'log-2027', '1001'))
          ?.classification
      ).toEqual(
        expect.objectContaining({
          outcome: 'IGNORED',
          reasons: [{ code: 'OUTSIDE_ACCREDITATION_PERIOD' }]
        })
      )
      expect((await getWasteBalance(env)).amount).toBe(0)
    })
  })

  describe('a registered-only exporter', () => {
    it('fills in the export from the 2026 row and keeps the supplied refusal, once 2026 has closed', async () => {
      uploadOn('2027-03-21T00:00:00.000Z')
      const env = await setupRegisteredOnlyWith2026Row()

      await submitted(
        env,
        CURRENT_YEAR,
        'log-2027',
        registeredOnly2027Log({
          ROW_ID: 2001,
          TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED: null,
          DATE_OF_EXPORT: null,
          OSR_ID: null,
          WAS_THE_WASTE_REFUSED: 'Yes'
        })
      )

      const row = await storedRow(
        env,
        ledgerIdOf({ ...env, accreditationNumber: null }),
        'log-2027',
        '2001'
      )
      expect(row?.data).toEqual(
        expect.objectContaining({
          PREVIOUS_YEAR_ROW_ID: 2001,
          TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED: 9.5,
          DATE_OF_EXPORT: '2026-12-20T00:00:00.000Z',
          OSR_ID: 100,
          WAS_THE_WASTE_REFUSED: 'Yes'
        })
      )
      expect(row?.link).toEqual(
        expect.objectContaining({
          year: PREVIOUS_YEAR,
          rowId: '2001',
          suppliedFields: expect.arrayContaining(['WAS_THE_WASTE_REFUSED'])
        })
      )
    })

    it('rejects a stop the 2027 row gives for a load exported in December 2026, on that cell, until 20 March 2027', async () => {
      uploadOn('2027-03-20T23:59:59.000Z')
      const env = await setupRegisteredOnlyWith2026Row()

      const validated = await upload(
        env,
        CURRENT_YEAR,
        'log-2027',
        registeredOnly2027Log({
          ROW_ID: 2002,
          TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED: null,
          DATE_OF_EXPORT: null,
          OSR_ID: null,
          WAS_THE_WASTE_STOPPED: 'Yes'
        })
      )

      expect(validated.status).toBe(SUMMARY_LOG_STATUS.INVALID)
      expect(validated.validation.failures).toStrictEqual([
        expect.objectContaining({
          errorCode: 'PREVIOUS_YEAR_ROW_MISSING_REFUSED_OR_STOPPED',
          actual: 'Yes',
          previousYearRowId: '2001',
          deadline: '2027-03-20',
          affectedReport: { year: 2026, cadence: 'quarterly', period: 4 },
          location: expect.objectContaining({
            header: 'WAS_THE_WASTE_STOPPED',
            rowId: '2002'
          })
        })
      ])
    })

    it('reports a load exported in December 2026 once, in Q4 2026, when a 2027 row links to it', async () => {
      uploadOn('2027-02-15T10:00:00.000Z')
      const env = await setupRegisteredOnlyWith2026Row({
        TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED: 9.5,
        DATE_OF_EXPORT: '2026-12-20T00:00:00.000Z'
      })
      await submitted(
        env,
        CURRENT_YEAR,
        'log-2027',
        registeredOnly2027Log(
          {},
          {
            ROW_ID: 2003,
            PREVIOUS_YEAR_ROW_ID: null,
            TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED: 4,
            DATE_OF_EXPORT: '2027-01-05T00:00:00.000Z'
          }
        )
      )

      /**
       * @param {import('#common/helpers/dates/year.js').Year} year
       * @param {number} quarter
       */
      const quarterlyExported = async (year, quarter) => {
        const response = await env.server.inject({
          method: 'GET',
          url: `/organisations/${env.organisationNumber}/registrations/${env.registrationNumber}/reports/${year}/quarterly/${quarter}/submissions/1`,
          ...asOperator()
        })
        expect(response.statusCode).toBe(StatusCodes.OK)
        return JSON.parse(response.payload).exportActivity.totalTonnageExported
      }

      vi.setSystemTime(new Date('2027-04-15T10:00:00.000Z'))
      expect(await quarterlyExported(PREVIOUS_YEAR, 4)).toBe(9.5)
      expect(await quarterlyExported(CURRENT_YEAR, 1)).toBe(4)
    })

    it('rejects an export value the 2027 row gives differently from the 2026 row, while 2026 can still be corrected', async () => {
      beforeThe2026CorrectionDeadline()
      const env = await setupRegisteredOnlyWith2026Row()

      const validated = await upload(
        env,
        CURRENT_YEAR,
        'log-2027',
        registeredOnly2027Log({ CONTAINER_NUMBER: 'CONT-2027' })
      )

      expect(validated.status).toBe(SUMMARY_LOG_STATUS.INVALID)
      expect(validated.validation.failures).toStrictEqual([
        expect.objectContaining({
          errorCode: 'PREVIOUS_YEAR_ROW_VALUE_DIFFERS',
          actual: 'CONT-2027',
          previousYearRowId: '2001',
          deadline: '2027-03-20',
          location: expect.objectContaining({
            table: 'LOADS_EXPORTED',
            rowId: '2002',
            header: 'CONTAINER_NUMBER'
          })
        })
      ])
    })

    it('keeps an overseas reprocessor name the 2027 row gives where the 2026 row has none', async () => {
      beforeThe2026CorrectionDeadline()
      const env = await setupRegisteredOnlyWith2026Row({ OSR_NAME: null })

      await submitted(
        env,
        CURRENT_YEAR,
        'log-2027',
        registeredOnly2027Log({ OSR_NAME: 'Overseas Reprocessor B' })
      )

      const row = await storedRow(
        env,
        ledgerIdOf({ ...env, accreditationNumber: null }),
        'log-2027',
        '2002'
      )
      expect(row?.data.OSR_NAME).toBe('Overseas Reprocessor B')
      expect(row?.link?.suppliedFields).toContain('OSR_NAME')
    })

    it('keeps an exit port and DWT export ID the 2027 row gives, which the 2026 template has no columns for', async () => {
      beforeThe2026CorrectionDeadline()
      const env = await setupRegisteredOnlyWith2026Row()

      await submitted(
        env,
        CURRENT_YEAR,
        'log-2027',
        registeredOnly2027Log({
          EXIT_PORT: 'Dover',
          DWT_EXPORT_ID: 'DWT-2026-00012345'
        })
      )

      const row = await storedRow(
        env,
        ledgerIdOf({ ...env, accreditationNumber: null }),
        'log-2027',
        '2002'
      )
      expect(row?.data).toEqual(
        expect.objectContaining({
          EXIT_PORT: 'Dover',
          DWT_EXPORT_ID: 'DWT-2026-00012345'
        })
      )
      expect(row?.link?.suppliedFields).toEqual(
        expect.arrayContaining(['EXIT_PORT', 'DWT_EXPORT_ID'])
      )
    })

    it('uses an overseas reprocessor name the 2027 row gives differently from the 2026 row, once 2026 has closed', async () => {
      uploadOn('2027-03-21T00:00:00.000Z')
      const env = await setupRegisteredOnlyWith2026Row({
        OSR_NAME: 'Overseas Reprocessor A'
      })

      await submitted(
        env,
        CURRENT_YEAR,
        'log-2027',
        registeredOnly2027Log({ OSR_NAME: 'Overseas Reprocessor B' })
      )

      expect(
        (
          await storedRow(
            env,
            ledgerIdOf({ ...env, accreditationNumber: null }),
            'log-2027',
            '2002'
          )
        )?.data.OSR_NAME
      ).toBe('Overseas Reprocessor B')
    })

    it('rejects a Basel export code the 2027 row gives for a 2026 export with none, on that cell, until 20 March 2027', async () => {
      beforeThe2026CorrectionDeadline()
      const env = await setupRegisteredOnlyWith2026Row({
        BASEL_EXPORT_CODE: null
      })

      const validated = await upload(
        env,
        CURRENT_YEAR,
        'log-2027',
        registeredOnly2027Log({ BASEL_EXPORT_CODE: 'B3020' })
      )

      expect(validated.status).toBe(SUMMARY_LOG_STATUS.INVALID)
      expect(validated.validation.failures).toStrictEqual([
        expect.objectContaining({
          errorCode: 'PREVIOUS_YEAR_ROW_MISSING_DATA',
          actual: 'B3020',
          previousYearRowId: '2001',
          deadline: '2027-03-20',
          location: expect.objectContaining({
            table: 'LOADS_EXPORTED',
            rowId: '2002',
            header: 'BASEL_EXPORT_CODE'
          })
        })
      ])
    })

    it('rejects a row whose previous-year row ID names no 2026 row', async () => {
      const env = await setupRegisteredOnlyWith2026Row()

      const validated = await upload(
        env,
        CURRENT_YEAR,
        'log-2027',
        registeredOnly2027Log({
          PREVIOUS_YEAR_ROW_ID: 2999,
          DATE_OF_EXPORT: '2027-01-05T00:00:00.000Z'
        })
      )

      expect(validated.status).toBe(SUMMARY_LOG_STATUS.INVALID)
      expect(validated.validation.failures).toStrictEqual([
        expect.objectContaining({
          errorCode: 'PREVIOUS_YEAR_ROW_NOT_FOUND',
          actual: 2999,
          location: expect.objectContaining({
            table: 'LOADS_EXPORTED',
            rowId: '2002',
            header: 'PREVIOUS_YEAR_ROW_ID'
          })
        })
      ])
    })

    it('rejects a second row linking the same 2026 row, naming the first', async () => {
      const env = await setupRegisteredOnlyWith2026Row()

      const validated = await upload(
        env,
        CURRENT_YEAR,
        'log-2027',
        registeredOnly2027Log({}, { ROW_ID: 2003 })
      )

      expect(validated.status).toBe(SUMMARY_LOG_STATUS.INVALID)
      expect(validated.validation.failures).toStrictEqual([
        expect.objectContaining({
          errorCode: 'PREVIOUS_YEAR_ROW_ALREADY_LINKED',
          previousYearRowId: '2001',
          alreadyLinkedRowId: '2002',
          location: expect.objectContaining({
            table: 'LOADS_EXPORTED',
            rowId: '2003',
            header: 'PREVIOUS_YEAR_ROW_ID'
          })
        })
      ])
    })

    it.each([
      [
        'neither refused nor stopped, on the previous year Row ID entered',
        { WAS_THE_WASTE_REFUSED: 'No', WAS_THE_WASTE_STOPPED: 'No' },
        'PREVIOUS_YEAR_ROW_RECEIVED_BY_OSR',
        'PREVIOUS_YEAR_ROW_ID',
        2001
      ],
      [
        'stopped and repatriated, on its repatriation date',
        {
          WAS_THE_WASTE_REFUSED: 'No',
          WAS_THE_WASTE_STOPPED: 'Yes',
          DATE_THE_REFUSED_STOPPED_WASTE_REPATRIATED: '2026-12-30T00:00:00.000Z'
        },
        'PREVIOUS_YEAR_ROW_REPATRIATED',
        'DATE_THE_REFUSED_STOPPED_WASTE_REPATRIATED',
        null
      ]
    ])(
      'rejects a link to a 2026 load %s',
      async (_, previousYearRow, errorCode, header, actual) => {
        const env = await setupRegisteredOnlyWith2026Row(previousYearRow)

        const validated = await upload(
          env,
          CURRENT_YEAR,
          'log-2027',
          registeredOnly2027Log()
        )

        expect(validated.status).toBe(SUMMARY_LOG_STATUS.INVALID)
        expect(validated.validation.failures).toStrictEqual([
          expect.objectContaining({
            code: 'PREVIOUS_YEAR_LINK',
            errorCode,
            actual,
            previousYearRowId: '2001',
            location: expect.objectContaining({ rowId: '2002', header })
          })
        ])
        expect(
          await storedRow(
            env,
            ledgerIdOf({ ...env, accreditationNumber: null }),
            'log-2027',
            '2002'
          )
        ).toBeUndefined()
      }
    )

    describe('a link to a 2026 row exported with no overseas reprocessor', () => {
      /** @param {string} uploadedAt */
      const uploadLinkedOn = async (uploadedAt) => {
        uploadOn(uploadedAt)
        const env = await setupRegisteredOnlyWith2026Row({ OSR_ID: null })
        const validated = await upload(
          env,
          CURRENT_YEAR,
          'log-2027',
          registeredOnly2027Log()
        )
        return { env, validated }
      }

      it('is rejected on its overseas reprocessor until 20 March 2027, with nothing stored', async () => {
        const { env, validated } = await uploadLinkedOn(
          '2027-03-20T23:59:59.000Z'
        )

        expect(validated.status).toBe(SUMMARY_LOG_STATUS.INVALID)
        expect(validated.validation.failures).toStrictEqual([
          {
            code: 'PREVIOUS_YEAR_LINK',
            errorCode: 'PREVIOUS_YEAR_ROW_MISSING_DATA',
            actual: 100,
            expected: 2026,
            previousYearRowId: '2001',
            deadline: '2027-03-20',
            location: expect.objectContaining({
              table: 'LOADS_EXPORTED',
              rowId: '2002',
              header: 'OSR_ID'
            })
          }
        ])
        expect(
          await storedRow(
            env,
            ledgerIdOf({ ...env, accreditationNumber: null }),
            'log-2027',
            '2002'
          )
        ).toBeUndefined()
      })

      it('is accepted from 21 March 2027', async () => {
        const { validated } = await uploadLinkedOn('2027-03-21T00:00:00.000Z')

        expect(validated.status).toBe(SUMMARY_LOG_STATUS.VALIDATED)
      })
    })

    it('rejects a link to a 2026 load with a tonnage exported but no date as missing data, even when the 2027 row gives the date it cannot supply', async () => {
      beforeThe2026CorrectionDeadline()
      const env = await setupRegisteredOnlyWith2026Row({ DATE_OF_EXPORT: null })

      const validated = await upload(
        env,
        CURRENT_YEAR,
        'log-2027',
        registeredOnly2027Log({ DATE_OF_EXPORT: '2027-01-05T00:00:00.000Z' })
      )

      expect(validated.status).toBe(SUMMARY_LOG_STATUS.INVALID)
      expect(validated.validation.failures).toStrictEqual([
        expect.objectContaining({
          errorCode: 'PREVIOUS_YEAR_ROW_MISSING_DATA',
          previousYearRowId: '2001',
          deadline: '2027-03-20',
          location: expect.objectContaining({
            table: 'LOADS_EXPORTED',
            rowId: '2002',
            header: 'DATE_OF_EXPORT'
          })
        })
      ])
      expect(
        await storedRow(
          env,
          ledgerIdOf({ ...env, accreditationNumber: null }),
          'log-2027',
          '2002'
        )
      ).toBeUndefined()
    })
  })
})
