import { toYear } from '#common/helpers/dates/year.js'
import {
  buildReadReprocessorRegistration,
  REPROCESSOR_NUMBER
} from '#organisation-read-model/test-support.js'
import { resubmissionReasonsFor } from './resubmission-reasons.js'

/**
 * @import { Report } from '#reports/repository/port.js'
 * @import { SummaryLogsRepository } from '#summary-logs/repository/port.js'
 * @import { SummaryLogRowStatesRepository } from '#waste-records/index.js'
 */

const LEDGER_ID = {
  organisationNumber: /** @type {never} */ ('500001'),
  registrationNumber: REPROCESSOR_NUMBER,
  accreditationNumber: null,
  year: toYear(2026)
}

/**
 * A legacy report, stored before a source was required: the repositories
 * refuse to store one now, so it is built here rather than through them.
 */
const reportWithNoSource = /** @type {Report} */ (
  /** @type {unknown} */ ({ id: 'report-1', submissionNumber: 1 })
)

/** No summary log was submitted, so no row states are ever read. */
const summaryLogsRepository = /** @type {SummaryLogsRepository} */ (
  /** @type {unknown} */ ({
    findAll: async () => [],
    findLatestSubmitted: async () => null
  })
)
const summaryLogRowStatesRepository =
  /** @type {SummaryLogRowStatesRepository} */ (/** @type {unknown} */ ({}))

/** @param {boolean} resubmitted */
const reasonsForOperatorRequest = (resubmitted) =>
  resubmissionReasonsFor({
    report: reportWithNoSource,
    resubmissionRequired: {
      operatorRequested: {
        requestedAt: '2026-12-02T10:14:00.000Z',
        requestedBy: { id: 'user-1', position: 'Director' }
      }
    },
    resubmitted,
    period: { year: toYear(2026), cadence: 'quarterly', period: 1 },
    reportRegistration: {
      registration: buildReadReprocessorRegistration(),
      accreditation: null
    },
    ledgerId: LEDGER_ID,
    summaryLogsRepository,
    summaryLogRowStatesRepository
  })

describe('resubmissionReasonsFor', () => {
  it.each([
    ['still requires resubmission', false],
    ['has since been resubmitted', true]
  ])(
    'says why no comparison is possible for a report that records no source and %s, with nothing to link',
    async (_, resubmitted) => {
      const reasons = await reasonsForOperatorRequest(resubmitted)

      expect(reasons.changesSinceSubmission).toEqual({
        cannotCompare: 'its report records no source',
        reportSource: null,
        latest: null
      })
    }
  )
})
