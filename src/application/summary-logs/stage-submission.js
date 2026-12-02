import { PermanentError } from '#server/queue-consumer/permanent-error.js'
import { writeSummaryLogRowStates } from '#waste-records/application/write-summary-log-row-states.js'
import { SummaryLogRowStateConflictError } from '#waste-records/repository/port.js'
import { pickLedgerId } from '#waste-balances/repository/ledger-schema.js'
import { submissionCommitOf } from './submission-commit.js'

/**
 * @import {ValidatedWasteRecord} from '#application/waste-records/transform-from-summary-log.js'
 * @import {SummaryLogCommit} from '#domain/summary-logs/commit.js'
 * @import {SummaryLogContext} from './classification-context.js'
 * @import {SummaryLogRowStatesRepository} from '#waste-records/repository/port.js'
 * @import {RecordChange} from './record-change.js'
 * @import {SubmittedSummaryLog} from './validate-issue-logging.js'
 */

/**
 * Writes a validated summary log's row states and works out what submitting it
 * commits. The rows stay inert until a summary-log-submitted event names the
 * summary log (ADR-0037), so an upload that is never submitted changes nothing.
 *
 * @param {object} params
 * @param {SubmittedSummaryLog} params.summaryLog
 * @param {ValidatedWasteRecord[]} params.wasteRecords
 * @param {SummaryLogContext} params.classificationContext
 * @param {Map<string, RecordChange>} params.recordChanges
 * @param {SummaryLogRowStatesRepository} params.summaryLogRowStatesRepository
 * @returns {Promise<SummaryLogCommit>}
 */
export const stageSubmission = async ({
  summaryLog,
  wasteRecords,
  classificationContext,
  recordChanges,
  summaryLogRowStatesRepository
}) => {
  const ledgerId = pickLedgerId(summaryLog)
  const summaryLogId = summaryLog.file.id

  const commit = submissionCommitOf({
    wasteRecords,
    classificationContext,
    recordChanges
  })

  try {
    await writeSummaryLogRowStates({
      summaryLogRowStatesRepository,
      wasteRecords: wasteRecords.map(({ record }) => record),
      classificationContext,
      ledgerId,
      summaryLogId
    })
  } catch (error) {
    // An earlier attempt read the log differently, so its rows no longer
    // reproduce this attempt's credit (ADR-0058).
    if (error instanceof SummaryLogRowStateConflictError) {
      throw new PermanentError(`${error.message}: it must be uploaded again`)
    }
    throw error
  }

  return { ...commit, rowStatesWritten: true }
}
