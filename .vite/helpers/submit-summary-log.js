import {
  createInMemorySummaryLogsRepository,
  summaryLogFactory
} from '#summary-logs/test-support.js'
import { createInMemorySummaryLogRowStatesRepository } from '#waste-records/test-support.js'
import { createMockLogger } from '#test/mock-logger.js'
import { toSummaryLogFileId, toSummaryLogId } from '#summary-logs/domain/ids.js'
import { createLaggingStores } from '#common/helpers/lagging-store.js'

/**
 * @import { LaggingStores } from '#common/helpers/lagging-store.js'
 * @import { SummaryLogsRepository } from '#summary-logs/repository/port.js'
 * @import { WasteBalanceLedgerId } from '#waste-balances/repository/ledger-schema.js'
 * @import { SummaryLogRowStatesRepository } from '#waste-records/index.js'
 * @import { SummaryLogRowStateEntry } from '#waste-records/index.js'
 */

/**
 * @typedef {{
 *   laggingStores: LaggingStores,
 *   summaryLogsRepository: SummaryLogsRepository,
 *   summaryLogRowStatesRepository: SummaryLogRowStatesRepository
 * }} SummaryLogStores
 */

/**
 * @typedef {WasteBalanceLedgerId & {
 *   organisationId: string,
 *   registrationId: string,
 *   accreditationId: string | null
 * }} SummaryLogLedger
 */

/**
 * @typedef {{
 *   fileId: string,
 *   submittedAt: string,
 *   entries: SummaryLogRowStateEntry[]
 * }} Submission
 */

/** @returns {SummaryLogStores} */
export const emptySummaryLogStores = () => {
  const laggingStores = createLaggingStores()
  return {
    laggingStores,
    summaryLogsRepository:
      createInMemorySummaryLogsRepository(laggingStores)(createMockLogger()),
    summaryLogRowStatesRepository: createInMemorySummaryLogRowStatesRepository(
      undefined,
      laggingStores
    )()
  }
}

/**
 * Submits a summary log for the ledger's year: its row states on the ledger,
 * and the submitted summary log a report resolves as the head for that year.
 *
 * @param {SummaryLogStores} stores
 * @param {SummaryLogLedger} ledgerId
 * @param {Submission} submission
 */
export const submitSummaryLog = async (
  { laggingStores, summaryLogsRepository, summaryLogRowStatesRepository },
  ledgerId,
  { fileId, submittedAt, entries }
) => {
  await summaryLogRowStatesRepository.upsertSummaryLogRowStates(
    ledgerId,
    entries,
    toSummaryLogFileId(fileId)
  )
  await summaryLogsRepository.insert(
    toSummaryLogId(`log-${fileId}`),
    summaryLogFactory.submitted({
      ...ledgerId,
      file: { id: toSummaryLogFileId(fileId) },
      submittedAt
    })
  )
  await laggingStores.settled()
}
