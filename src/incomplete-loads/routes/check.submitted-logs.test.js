import { StatusCodes } from 'http-status-codes'
import { http, HttpResponse } from 'msw'

import { toYear } from '#common/helpers/dates/year.js'
import {
  accredited2026Log,
  allowFutureDates,
  openNextYear,
  PREVIOUS_YEAR_ACCREDITATION_NUMBER,
  setupRegisteredOnlyWith2026Row,
  setupWasteBalanceIntegrationEnvironment,
  submitted
} from '#routes/v1/organisations/registrations/summary-logs/integration-test-helpers.js'
import { asOperator } from '#test/inject-auth.js'
import { setupAuthContext } from '#vite/helpers/setup-auth-mocking.js'

const PREVIOUS_YEAR = toYear(2026)
const CURRENT_YEAR = toYear(2027)

const EXPORTED_AND_RECEIVED_IN_DECEMBER_2026 = {
  interimSite: 'No',
  osrId: 100,
  exportTonnage: 25,
  exportDate: '2026-12-28',
  exportControls: 'Article 18 (Green list)',
  baselCode: 'B3020',
  customsCode: '123456',
  containerNumber: 'CONT123456',
  wasteRefused: 'No',
  wasteStopped: 'No',
  dateReceivedByOsr: '2026-12-30'
}

/**
 * The 2026 check of the environment's stream of its kind, as its operator's
 * upload page asks it.
 *
 * @param {Awaited<ReturnType<typeof setupWasteBalanceIntegrationEnvironment>>} env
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

    it('is available, with a records link, when a load is incomplete', async () => {
      const env = await setup()
      await submitted(env, PREVIOUS_YEAR, 'log-2026', accredited2026Log())

      expect(await check2026(env)).toEqual({
        status: 'available',
        records: `/organisations/${env.organisationNumber}/registrations/${env.registrationNumber}/accreditations/2026/incomplete-loads/records.csv`
      })
    })

    it('has no incomplete loads, with no records link, when every load is complete', async () => {
      const env = await setup()
      await submitted(
        env,
        PREVIOUS_YEAR,
        'log-2026',
        accredited2026Log(EXPORTED_AND_RECEIVED_IN_DECEMBER_2026)
      )

      expect(await check2026(env)).toEqual({
        status: 'noIncompleteLoads',
        records: undefined
      })
    })

    it('reads the latest submitted log, so a correction completing the last load is reflected', async () => {
      const env = await setup()
      await submitted(env, PREVIOUS_YEAR, 'log-2026', accredited2026Log())
      await submitted(
        env,
        PREVIOUS_YEAR,
        'log-2026-corrected',
        accredited2026Log(EXPORTED_AND_RECEIVED_IN_DECEMBER_2026)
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
      const env = await setupRegisteredOnlyWith2026Row({
        WAS_THE_WASTE_REFUSED: 'No',
        WAS_THE_WASTE_STOPPED: 'No'
      })

      expect(await check2026(env)).toEqual({
        status: 'noIncompleteLoads',
        records: undefined
      })
    })
  })
})
