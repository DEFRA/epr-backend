import { StatusCodes } from 'http-status-codes'
import { http, HttpResponse } from 'msw'

import { toYear } from '#common/helpers/dates/year.js'
import {
  accredited2026Log,
  accredited2026LogOf,
  accredited2027Log,
  allowFutureDates,
  createRegisteredOnlyMeta,
  createRegisteredOnlyReceivedRow,
  linkedRow,
  openNextYear,
  PREVIOUS_YEAR_ACCREDITATION_NUMBER,
  REGISTERED_ONLY_EXPORTED_ROW,
  registeredOnly2027Log,
  setupRegisteredOnlyWith2026Row,
  setupWasteBalanceIntegrationEnvironment,
  submitted,
  tableOf,
  uploadOn
} from '#routes/v1/organisations/registrations/summary-logs/integration-test-helpers.js'
import { asOperator } from '#test/inject-auth.js'
import { setupAuthContext } from '#vite/helpers/setup-auth-mocking.js'
import {
  ACCREDITED_HEADER,
  REGISTERED_ONLY_HEADER
} from './records-test-helpers.js'

const PREVIOUS_YEAR = toYear(2026)
const CURRENT_YEAR = toYear(2027)

const EXPORTED_IN_DECEMBER_2026 = {
  interimSite: 'No',
  osrId: 100,
  exportTonnage: 25,
  exportDate: '2026-12-28',
  exportControls: 'Article 18 (Green list)',
  baselCode: 'B3020',
  customsCode: '123456',
  containerNumber: 'CONT123456',
  wasteRefused: 'No',
  wasteStopped: 'No'
}

/**
 * @param {Awaited<ReturnType<typeof setupWasteBalanceIntegrationEnvironment>>} env
 */
const download2026 = (env) => {
  const registration = `/organisations/${env.organisationNumber}/registrations/${env.registrationNumber}`
  return env.server.inject({
    method: 'GET',
    url: env.accredited
      ? `${registration}/accreditations/${PREVIOUS_YEAR}/incomplete-loads/records.csv`
      : `${registration}/incomplete-loads/${PREVIOUS_YEAR}/records.csv`,
    ...asOperator()
  })
}

/**
 * The 2026 incomplete loads of the environment's stream of its kind, as the
 * lines of the CSV its operator downloads.
 *
 * @param {Awaited<ReturnType<typeof setupWasteBalanceIntegrationEnvironment>>} env
 */
const incompleteLoads2026 = async (env) => {
  const response = await download2026(env)
  expect(response.statusCode).toBe(StatusCodes.OK)
  return {
    filename: response.headers['content-disposition'],
    lines: response.payload
      .split('\n')
      .filter((/** @type {string} */ line) => line !== '')
  }
}

describe('GET the incomplete loads records of a submitted 2026 log', () => {
  const { getServer } = setupAuthContext()

  beforeEach(() => {
    getServer().use(
      http.post(
        'http://localhost:3001/v1/organisations/:orgId/registrations/:regId/summary-logs/:summaryLogId/upload-completed',
        () => HttpResponse.json({ success: true }, { status: 200 })
      )
    )
  })

  describe('for an accredited exporter accredited in both years', () => {
    const setup = async () => {
      openNextYear()
      allowFutureDates()
      return setupWasteBalanceIntegrationEnvironment({
        processingType: 'exporter',
        year: CURRENT_YEAR,
        previousYearAccreditationNumber: PREVIOUS_YEAR_ACCREDITATION_NUMBER
      })
    }

    it('lists exactly the loads a 2027 row can still link to, in row ID order, named after the 2026 accreditation', async () => {
      const env = await setup()
      await submitted(
        env,
        PREVIOUS_YEAR,
        'log-2026',
        accredited2026LogOf([
          { rowId: 10001, yourReference: 'NOT-EXPORTED' },
          {
            rowId: 1501,
            ...EXPORTED_IN_DECEMBER_2026,
            dateReceivedByOsr: '2026-12-30'
          },
          { rowId: 1500, ...EXPORTED_IN_DECEMBER_2026 },
          {
            rowId: 1502,
            ...EXPORTED_IN_DECEMBER_2026,
            wasteRefused: 'Yes',
            dateRepatriated: '2026-12-31'
          },
          {
            rowId: 1503,
            ...EXPORTED_IN_DECEMBER_2026,
            wasteStopped: 'Yes',
            dateRepatriated: '2026-12-31'
          }
        ])
      )

      expect(await incompleteLoads2026(env)).toEqual({
        filename: `attachment; filename="${PREVIOUS_YEAR_ACCREDITATION_NUMBER}-2026-incomplete-loads.csv"`,
        lines: [
          ACCREDITED_HEADER,
          '1500,,2026-12-10,850,2026-12-28,CONT123456,100,REF123',
          '10001,,2026-12-10,850,,,,NOT-EXPORTED'
        ]
      })
    })

    it('is not found, as having no incomplete loads, when every load of the log is complete', async () => {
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

      const response = await download2026(env)

      expect(response.statusCode).toBe(StatusCodes.NOT_FOUND)
      expect(JSON.parse(response.payload).errors).toEqual([
        expect.objectContaining({ code: 'no-incomplete-loads' })
      ])
    })

    it('keeps a load a submitted 2027 row links to, with that row’s ID', async () => {
      const env = await setup()
      await submitted(env, PREVIOUS_YEAR, 'log-2026', accredited2026Log())
      await submitted(
        env,
        CURRENT_YEAR,
        'log-2027',
        accredited2027Log([{ rowId: 1002 }, linkedRow()])
      )

      expect((await incompleteLoads2026(env)).lines).toEqual([
        ACCREDITED_HEADER,
        '1500,1001,2026-12-10,850,,,,REF123'
      ])
    })

    it('reads the latest submitted 2026 log, so a correction is reflected', async () => {
      const env = await setup()
      await submitted(
        env,
        PREVIOUS_YEAR,
        'log-2026',
        accredited2026Log({ yourReference: 'BEFORE' })
      )
      await submitted(
        env,
        PREVIOUS_YEAR,
        'log-2026-corrected',
        accredited2026Log({ yourReference: 'CORRECTED' })
      )

      expect((await incompleteLoads2026(env)).lines).toEqual([
        ACCREDITED_HEADER,
        '1500,,2026-12-10,850,,,,CORRECTED'
      ])
    })
  })

  describe('for a registered-only exporter', () => {
    it('lists exactly the Exported tab’s loads a 2027 row can still link to, named after the registration', async () => {
      openNextYear()
      allowFutureDates()
      const env = await setupWasteBalanceIntegrationEnvironment({
        processingType: 'exporter',
        accredited: false,
        year: CURRENT_YEAR
      })
      await submitted(env, PREVIOUS_YEAR, 'log-2026', {
        meta: createRegisteredOnlyMeta('EXPORTER_REGISTERED_ONLY'),
        data: {
          RECEIVED_LOADS_FOR_EXPORT: tableOf('Received', [
            createRegisteredOnlyReceivedRow(
              { rowId: 1001, month: '2026-12-01' },
              {
                monthHeader: 'MONTH_RECEIVED_FOR_EXPORT',
                tonnageHeader: 'TONNAGE_RECEIVED_FOR_EXPORT'
              }
            )
          ]),
          LOADS_EXPORTED: tableOf('Exported', [
            { ...REGISTERED_ONLY_EXPORTED_ROW, ROW_ID: 2003 },
            {
              ...REGISTERED_ONLY_EXPORTED_ROW,
              ROW_ID: 2001,
              WAS_THE_WASTE_REFUSED: 'No',
              WAS_THE_WASTE_STOPPED: 'No'
            },
            {
              ...REGISTERED_ONLY_EXPORTED_ROW,
              ROW_ID: 2002,
              WAS_THE_WASTE_REFUSED: 'Yes',
              WAS_THE_WASTE_STOPPED: 'No'
            },
            {
              ...REGISTERED_ONLY_EXPORTED_ROW,
              ROW_ID: 2004,
              WAS_THE_WASTE_REFUSED: 'No',
              WAS_THE_WASTE_STOPPED: 'Yes',
              DATE_THE_REFUSED_STOPPED_WASTE_REPATRIATED:
                '2026-12-30T00:00:00.000Z'
            }
          ])
        }
      })

      expect(await incompleteLoads2026(env)).toEqual({
        filename: `attachment; filename="${env.registrationNumber}-2026-incomplete-loads.csv"`,
        lines: [
          REGISTERED_ONLY_HEADER,
          '2002,,9.5,2026-12-20,100,CONT123456',
          '2003,,9.5,2026-12-20,100,CONT123456'
        ]
      })
    })

    it('keeps a load a submitted 2027 row links to, with that row’s ID', async () => {
      uploadOn('2027-03-21T00:00:00.000Z')
      const env = await setupRegisteredOnlyWith2026Row()
      await submitted(
        env,
        CURRENT_YEAR,
        'log-2027',
        registeredOnly2027Log({
          TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED: null,
          DATE_OF_EXPORT: null,
          OSR_ID: null,
          WAS_THE_WASTE_REFUSED: 'Yes'
        })
      )

      expect((await incompleteLoads2026(env)).lines).toEqual([
        REGISTERED_ONLY_HEADER,
        '2001,2002,9.5,2026-12-20,100,CONT123456'
      ])
    })
  })
})
