import { summaryLogMetrics } from '#summary-logs/application/metrics.js'
import { toYear } from '#common/helpers/dates/year.js'
import { PROCESSING_TYPES } from '#summary-logs/domain/meta-fields.js'
import { SUMMARY_LOG_STATUS } from '#summary-logs/domain/status.js'
import { WASTE_RECORD_TYPE } from '#waste-records/index.js'
import { setupAuthContext } from '#vite/helpers/setup-auth-mocking.js'

import {
  accredited2026Log,
  accredited2027Log,
  allowFutureDates,
  EXPORTED_IN_JANUARY_2027,
  fileIdOf,
  linkedRow,
  openNextYear,
  PREVIOUS_YEAR_ACCREDITATION_NUMBER,
  PREVIOUS_YEAR_ROW_ID,
  setupWasteBalanceIntegrationEnvironment,
  submitted,
  submittedBeforeItsCorrectionDeadline,
  uploadAndValidate
} from './integration-test-helpers.js'
import {
  setTheClockAfterThe2026AccreditedDeadline,
  setTheClockBeforeThe2026AccreditedDeadline
} from './clock-test-helpers.js'

const PREVIOUS_YEAR = toYear(2026)
const CURRENT_YEAR = toYear(2027)

const EXPORTED_IN_DECEMBER_2026 = {
  ...EXPORTED_IN_JANUARY_2027,
  exportTonnage: 25,
  exportDate: '2026-12-28',
  dateReceivedByOsr: null
}

const RECEIVED_OVERSEAS_IN_JANUARY_2027 = {
  ...EXPORTED_IN_DECEMBER_2026,
  dateReceivedByOsr: '2027-01-06'
}

const THROUGH_AN_INTERIM_SITE = {
  interimSite: 'Yes',
  interimSiteId: 100,
  interimTonnage: 24
}

const CORRECTED_ROW = {
  wasteRecordType: WASTE_RECORD_TYPE.EXPORTED,
  rowId: '1001',
  previousYearRowId: String(PREVIOUS_YEAR_ROW_ID),
  fields: [{ field: 'DID_WASTE_PASS_THROUGH_AN_INTERIM_SITE' }]
}

const upload = async (env, year, summaryLogId, parsed) =>
  uploadAndValidate(
    env,
    { summaryLogId, fileId: fileIdOf(summaryLogId), year },
    parsed
  )

describe('A 2027 row that corrects its 2026 row after the correction deadline', () => {
  setupAuthContext()

  const setup = async () => {
    openNextYear()
    allowFutureDates()
    const env = await setupWasteBalanceIntegrationEnvironment({
      processingType: 'exporter',
      year: CURRENT_YEAR,
      previousYearAccreditationNumber: PREVIOUS_YEAR_ACCREDITATION_NUMBER
    })
    await submittedBeforeItsCorrectionDeadline(
      env,
      PREVIOUS_YEAR,
      'log-2026',
      accredited2026Log(EXPORTED_IN_DECEMBER_2026)
    )
    return env
  }

  it('accepts a changed interim site answer and lists the row', async () => {
    setTheClockAfterThe2026AccreditedDeadline()
    const env = await setup()
    const recordCorrections = vi.spyOn(
      summaryLogMetrics,
      'recordPreviousYearCorrectionsAfterDeadline'
    )

    const validated = await upload(
      env,
      CURRENT_YEAR,
      'log-2027',
      accredited2027Log([
        linkedRow({
          ...RECEIVED_OVERSEAS_IN_JANUARY_2027,
          ...THROUGH_AN_INTERIM_SITE
        })
      ])
    )

    expect(validated.status).toBe(SUMMARY_LOG_STATUS.VALIDATED)
    expect(validated.previousYearCorrectionsAfterDeadline).toStrictEqual({
      previousYear: 2026,
      count: 1,
      rows: [CORRECTED_ROW]
    })
    expect(recordCorrections).toHaveBeenCalledExactlyOnceWith(
      { processingType: PROCESSING_TYPES.EXPORTER },
      1
    )
  })

  it('does not list the row again when a later upload changes only its reference', async () => {
    setTheClockAfterThe2026AccreditedDeadline()
    const env = await setup()
    const corrected = {
      ...RECEIVED_OVERSEAS_IN_JANUARY_2027,
      ...THROUGH_AN_INTERIM_SITE
    }
    await submitted(
      env,
      CURRENT_YEAR,
      'log-2027',
      accredited2027Log([linkedRow(corrected)])
    )

    const validated = await upload(
      env,
      CURRENT_YEAR,
      'log-2027-again',
      accredited2027Log([linkedRow({ ...corrected, yourReference: 'REF-2' })])
    )

    expect(validated.loads.adjusted.valid.rowIds).toStrictEqual(['1001'])
    expect(validated.previousYearCorrectionsAfterDeadline).toStrictEqual({
      previousYear: 2026,
      count: 0,
      rows: []
    })
  })

  it('lists nothing, and records nothing, when the 2027 row repeats the 2026 interim site answer', async () => {
    setTheClockAfterThe2026AccreditedDeadline()
    const env = await setup()
    const recordCorrections = vi.spyOn(
      summaryLogMetrics,
      'recordPreviousYearCorrectionsAfterDeadline'
    )

    const validated = await upload(
      env,
      CURRENT_YEAR,
      'log-2027',
      accredited2027Log([linkedRow(RECEIVED_OVERSEAS_IN_JANUARY_2027)])
    )

    expect(validated.previousYearCorrectionsAfterDeadline).toStrictEqual({
      previousYear: 2026,
      count: 0,
      rows: []
    })
    expect(recordCorrections).not.toHaveBeenCalled()
  })

  it('lists nothing before the correction deadline, when the 2027 row must match the 2026 row', async () => {
    setTheClockBeforeThe2026AccreditedDeadline()
    const env = await setup()

    const validated = await upload(
      env,
      CURRENT_YEAR,
      'log-2027',
      accredited2027Log([linkedRow(RECEIVED_OVERSEAS_IN_JANUARY_2027)])
    )

    expect(validated.status).toBe(SUMMARY_LOG_STATUS.VALIDATED)
    expect(validated.previousYearCorrectionsAfterDeadline).toStrictEqual({
      previousYear: 2026,
      count: 0,
      rows: []
    })
  })

  it('leaves the corrections out of an upload that is rejected for another row', async () => {
    setTheClockAfterThe2026AccreditedDeadline()
    const env = await setup()

    const validated = await upload(
      env,
      CURRENT_YEAR,
      'log-2027',
      accredited2027Log([
        linkedRow({
          ...RECEIVED_OVERSEAS_IN_JANUARY_2027,
          ...THROUGH_AN_INTERIM_SITE
        }),
        linkedRow({ rowId: 1002, previousYearRowId: 9999 })
      ])
    )

    expect(validated.status).toBe(SUMMARY_LOG_STATUS.INVALID)
    expect(validated).not.toHaveProperty('previousYearCorrectionsAfterDeadline')
  })
})
