import { StatusCodes } from 'http-status-codes'
import { http, HttpResponse } from 'msw'

import { toYear } from '#common/helpers/dates/year.js'
import {
  accredited2026Log,
  accredited2026LogOf,
  allowFutureDates,
  createRegisteredOnlyMeta,
  createRegisteredOnlyReceivedRow,
  openNextYear,
  REGISTERED_ONLY_EXPORTED_ROW,
  setupRegisteredOnlyWith2026Row,
  setupWasteBalanceIntegrationEnvironment,
  submitted,
  tableOf
} from '#summary-logs/routes/integration-test-helpers.js'
import { asOperator } from '#test/inject-auth.js'
import { setupAuthContext } from '#vite/helpers/setup-auth-mocking.js'
import {
  COMPLETE_ACCREDITED_2026_LOAD,
  COMPLETE_REGISTERED_ONLY_2026_LOAD,
  EXPORTED_IN_DECEMBER_2026,
  setupAccreditedInBothYears
} from './records-test-helpers.js'
import { setTheClockBeforeThe2026AccreditedDeadline } from '#summary-logs/routes/clock-test-helpers.js'

const PREVIOUS_YEAR = toYear(2026)

/**
 * The 2026 check of the environment's stream of its kind, as its operator's
 * upload page asks it.
 *
 * @param {Awaited<ReturnType<typeof setupAccreditedInBothYears>>} env
 */
const check2026 = async (env) => {
  const registration = `/organisations/${env.organisationNumber}/registrations/${env.registrationNumber}`
  const response = await env.server.inject({
    method: 'GET',
    url: env.accredited
      ? `${registration}/accreditations/${PREVIOUS_YEAR}/incomplete-loads`
      : `${registration}/incomplete-loads/${PREVIOUS_YEAR}`,
    ...asOperator()
  })
  expect(response.statusCode).toBe(StatusCodes.OK)
  const { links, attributes } = JSON.parse(response.payload).data
  return { status: attributes.status, records: links.records }
}

describe('GET the incomplete loads check of a submitted 2026 log', () => {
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

  describe('for an accredited exporter accredited in both years', () => {
    it('is available, with a records link, when a load is incomplete', async () => {
      const env = await setupAccreditedInBothYears()
      await submitted(env, PREVIOUS_YEAR, 'log-2026', accredited2026Log())

      expect(await check2026(env)).toEqual({
        status: 'available',
        records: `/organisations/${env.organisationNumber}/registrations/${env.registrationNumber}/accreditations/2026/incomplete-loads/records.csv`
      })
    })

    it('is available when one load among complete ones is incomplete', async () => {
      const env = await setupAccreditedInBothYears()
      await submitted(
        env,
        PREVIOUS_YEAR,
        'log-2026',
        accredited2026LogOf([
          { rowId: 1500, ...COMPLETE_ACCREDITED_2026_LOAD },
          { rowId: 1501, ...EXPORTED_IN_DECEMBER_2026 },
          { rowId: 1502, ...COMPLETE_ACCREDITED_2026_LOAD }
        ])
      )

      expect((await check2026(env)).status).toBe('available')
    })

    it('has no incomplete loads, with no records link, when every load is complete', async () => {
      const env = await setupAccreditedInBothYears()
      await submitted(
        env,
        PREVIOUS_YEAR,
        'log-2026',
        accredited2026Log(COMPLETE_ACCREDITED_2026_LOAD)
      )

      expect(await check2026(env)).toEqual({
        status: 'noIncompleteLoads',
        records: undefined
      })
    })

    it('reads the latest submitted log, so a correction completing the last load is reflected', async () => {
      const env = await setupAccreditedInBothYears()
      await submitted(env, PREVIOUS_YEAR, 'log-2026', accredited2026Log())
      await submitted(
        env,
        PREVIOUS_YEAR,
        'log-2026-corrected',
        accredited2026Log(COMPLETE_ACCREDITED_2026_LOAD)
      )

      expect((await check2026(env)).status).toBe('noIncompleteLoads')
    })
  })

  describe('for a registered-only exporter', () => {
    it('is available, with a records link, when a load is incomplete', async () => {
      const env = await setupRegisteredOnlyWith2026Row()

      expect(await check2026(env)).toEqual({
        status: 'available',
        records: `/organisations/${env.organisationNumber}/registrations/${env.registrationNumber}/incomplete-loads/2026/records.csv`
      })
    })

    it('has no incomplete loads, with no records link, when every load is complete', async () => {
      const env = await setupRegisteredOnlyWith2026Row(
        COMPLETE_REGISTERED_ONLY_2026_LOAD
      )

      expect(await check2026(env)).toEqual({
        status: 'noIncompleteLoads',
        records: undefined
      })
    })

    it('has no incomplete loads when only a received load, which the next year cannot link to, is unfinished', async () => {
      openNextYear()
      allowFutureDates()
      const env = await setupWasteBalanceIntegrationEnvironment({
        processingType: 'exporter',
        accredited: false,
        year: toYear(2027)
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
            {
              ...REGISTERED_ONLY_EXPORTED_ROW,
              ...COMPLETE_REGISTERED_ONLY_2026_LOAD
            }
          ])
        }
      })

      expect((await check2026(env)).status).toBe('noIncompleteLoads')
    })
  })
})
