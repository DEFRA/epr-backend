import { StatusCodes } from 'http-status-codes'
import { http, HttpResponse } from 'msw'

import { toYear } from '#common/helpers/dates/year.js'
import { asServiceMaintainer } from '#test/inject-auth.js'
import { setupAuthContext } from '#vite/helpers/setup-auth-mocking.js'

import {
  accredited2026LogOf,
  allowFutureDates,
  EXPORTED_IN_JANUARY_2027,
  openNextYear,
  PREVIOUS_YEAR_ACCREDITATION_NUMBER,
  registeredOnly2026Log,
  REGISTERED_ONLY_EXPORTED_ROW,
  setupWasteBalanceIntegrationEnvironment,
  submitted,
  tableOf
} from './integration-test-helpers.js'

const PREVIOUS_YEAR = toYear(2026)
const CURRENT_YEAR = toYear(2027)

const EXPORTED_IN_DECEMBER_2026 = {
  ...EXPORTED_IN_JANUARY_2027,
  exportTonnage: 25,
  exportDate: '2026-12-28',
  dateReceivedByOsr: null
}

/**
 * Each listed load's row ID and why it is incomplete.
 *
 * @param {Awaited<ReturnType<typeof setupWasteBalanceIntegrationEnvironment>>} env
 * @param {string} stream - the stream's path below the registration
 */
const listedLoads = async (env, stream) => {
  const response = await env.server.inject({
    method: 'GET',
    url: `/organisations/${env.organisationNumber}/registrations/${env.registrationNumber}/${stream}/records.csv`,
    ...asServiceMaintainer()
  })
  expect(response.statusCode).toBe(StatusCodes.OK)
  return response.payload
    .split('\n')
    .slice(1)
    .filter((line) => line !== '')
    .map((line) => {
      const [, rowId, quotedReason, reason] =
        /^(\d+),[^,]*,(?:"([^"]*)"|([^,]*))/.exec(line) ?? []
      return [rowId, quotedReason ?? reason]
    })
}

/**
 * The loads listed are exactly those a 2027 row can still link to: the same
 * 2026 rows the linked-rows tests show a link to is rejected as already
 * complete are left out.
 */
describe('incomplete loads of a submitted 2026 log', () => {
  const { getServer } = setupAuthContext()

  beforeEach(() => {
    getServer().use(
      http.post(
        'http://localhost:3001/v1/organisations/:orgId/registrations/:regId/summary-logs/:summaryLogId/upload-completed',
        () => HttpResponse.json({ success: true }, { status: 200 })
      )
    )
    openNextYear()
    allowFutureDates()
  })

  it('lists the accredited loads not received overseas or repatriated', async () => {
    const env = await setupWasteBalanceIntegrationEnvironment({
      processingType: 'exporter',
      year: CURRENT_YEAR,
      previousYearAccreditationNumber: PREVIOUS_YEAR_ACCREDITATION_NUMBER
    })
    await submitted(
      env,
      PREVIOUS_YEAR,
      'log-2026',
      accredited2026LogOf([
        { rowId: 1500 },
        { rowId: 1501, ...EXPORTED_IN_DECEMBER_2026 },
        {
          rowId: 1502,
          ...EXPORTED_IN_DECEMBER_2026,
          dateReceivedByOsr: '2026-12-30'
        },
        {
          rowId: 1503,
          ...EXPORTED_IN_DECEMBER_2026,
          wasteRefused: 'Yes',
          dateRepatriated: '2026-12-31'
        },
        { rowId: 1504, ...EXPORTED_IN_DECEMBER_2026, wasteRefused: 'Yes' }
      ])
    )

    expect(
      await listedLoads(env, `accreditations/${PREVIOUS_YEAR}/incomplete-loads`)
    ).toStrictEqual([
      ['1500', 'Not yet exported'],
      ['1501', 'Not yet received by overseas reprocessor'],
      ['1504', 'Refused or stopped, not yet repatriated']
    ])
  })

  it('lists the registered-only loads not answered as received or repatriated', async () => {
    const env = await setupWasteBalanceIntegrationEnvironment({
      processingType: 'exporter',
      accredited: false,
      year: CURRENT_YEAR
    })
    await submitted(env, PREVIOUS_YEAR, 'log-2026', {
      ...registeredOnly2026Log(),
      data: {
        LOADS_EXPORTED: tableOf(
          'Exported',
          [
            { ROW_ID: 2001 },
            {
              ROW_ID: 2002,
              WAS_THE_WASTE_REFUSED: 'No',
              WAS_THE_WASTE_STOPPED: 'No'
            },
            {
              ROW_ID: 2003,
              WAS_THE_WASTE_REFUSED: 'No',
              WAS_THE_WASTE_STOPPED: 'Yes',
              DATE_THE_REFUSED_STOPPED_WASTE_REPATRIATED:
                '2026-12-30T00:00:00.000Z'
            },
            { ROW_ID: 2004, WAS_THE_WASTE_REFUSED: 'Yes' }
          ].map((row) => ({ ...REGISTERED_ONLY_EXPORTED_ROW, ...row }))
        )
      }
    })

    expect(
      await listedLoads(env, `incomplete-loads/${PREVIOUS_YEAR}`)
    ).toStrictEqual([
      ['2001', 'Refused or stopped not recorded'],
      ['2004', 'Refused or stopped, not yet repatriated']
    ])
  })
})
