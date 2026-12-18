/** @import {SummaryLogFileId} from '#summary-logs/domain/ids.js' */
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'

import { createLaggingStores } from '#common/helpers/lagging-store.js'
import { isSameLedger } from '#waste-balances/repository/ledger-schema.js'
import { monthPrefixBounds } from './period-filter.js'
import { SummaryLogRowStateConflictError } from './port.js'
import { validateSummaryLogRowStateInsert } from './validation.js'

/**
 * In-memory implementation of the summary-log row state repository.
 *
 * Backed by one lagging store — for tests, fixtures, and contract verification.
 * Its reads lag its writes, as `createLaggingStores` says.
 * Not durable, not concurrent-safe across processes. Excluded from the
 * production image by `.dockerignore`.
 */

/**
 * @typedef {import('./schema.js').SummaryLogRowState} SummaryLogRowState
 */

/**
 * @typedef {import('./schema.js').SummaryLogRowStateInsert} SummaryLogRowStateInsert
 */

/**
 * @typedef {import('./schema.js').SummaryLogRowStateEntry} SummaryLogRowStateEntry
 */

/** @import { WasteBalanceLedgerId } from '#waste-balances/repository/ledger-schema.js' */
/** @import { OrganisationNumber, RegistrationNumber } from '#domain/organisations/numbers.js' */
/** @import { PeriodFilter } from './period-filter.js' */
/** @import { LaggingStore, LaggingStores } from '#common/helpers/lagging-store.js' */

/**
 * @param {PeriodFilter} filter
 * @returns {(doc: SummaryLogRowState) => boolean}
 */
const isInPeriod = (filter) => {
  const { from, before } = monthPrefixBounds(filter)
  const { dateFields, undated } = filter
  const isWithin = (value) =>
    typeof value === 'string' &&
    value.localeCompare(from) >= 0 &&
    value.localeCompare(before) < 0

  return (doc) =>
    dateFields.some((field) => isWithin(doc.data[field])) ||
    (doc.wasteRecordType === undated.wasteRecordType &&
      (doc.data[undated.dateField] ?? null) === null)
}

/**
 * @param {SummaryLogRowStateInsert} doc
 * @param {SummaryLogRowStateInsert} candidate
 */
const matchesRowIdentity = (doc, candidate) =>
  isSameLedger(doc, candidate) &&
  doc.rowId === candidate.rowId &&
  doc.wasteRecordType === candidate.wasteRecordType

/**
 * @param {SummaryLogRowStateInsert} doc
 * @param {SummaryLogRowStateInsert} candidate
 */
const matchesCommittedState = (doc, candidate) =>
  matchesRowIdentity(doc, candidate) &&
  doc.processingType === candidate.processingType &&
  isDeepStrictEqual(doc.data, candidate.data) &&
  isDeepStrictEqual(doc.link, candidate.link) &&
  isDeepStrictEqual(doc.classification, candidate.classification)

/**
 * @param {SummaryLogRowState[]} storage
 * @param {WasteBalanceLedgerId} ledgerId
 * @param {SummaryLogFileId} summaryLogId
 * @returns {SummaryLogRowState[]}
 */
const rowStatesForSummaryLog = (storage, ledgerId, summaryLogId) =>
  structuredClone(
    storage.filter(
      (doc) =>
        isSameLedger(doc, ledgerId) && doc.summaryLogIds.includes(summaryLogId)
    )
  )

/**
 * @param {SummaryLogRowState[]} storage
 * @param {OrganisationNumber} organisationNumber
 * @param {RegistrationNumber} registrationNumber
 * @param {SummaryLogFileId} fileId
 * @returns {SummaryLogRowState[]}
 */
const rowStatesForSummaryLogFile = (
  storage,
  organisationNumber,
  registrationNumber,
  fileId
) =>
  structuredClone(
    storage.filter(
      (doc) =>
        doc.organisationNumber === organisationNumber &&
        doc.registrationNumber === registrationNumber &&
        doc.summaryLogIds.includes(fileId)
    )
  )

/**
 * @param {SummaryLogRowState[]} storage
 * @param {SummaryLogFileId[]} summaryLogIds
 * @returns {Generator<import('./port.js').SubmittedRowState>}
 */
function* submittedRowStatesForSummaryLogs(storage, summaryLogIds) {
  const asked = new Set(summaryLogIds)
  for (const doc of storage) {
    if (doc.summaryLogIds.some((id) => asked.has(id))) {
      yield structuredClone({
        organisationNumber: doc.organisationNumber,
        registrationNumber: doc.registrationNumber,
        accreditationNumber: doc.accreditationNumber,
        year: doc.year,
        wasteRecordType: doc.wasteRecordType,
        processingType: doc.processingType,
        data: doc.data
      })
    }
  }
}

/**
 * @param {SummaryLogRowState} doc
 * @returns {import('./port.js').WasteRecordState}
 */
const toWasteRecordState = ({
  rowId,
  wasteRecordType,
  processingType,
  data,
  link,
  classification
}) => ({
  rowId,
  wasteRecordType,
  processingType,
  data,
  ...(link && { link }),
  classification
})

/**
 * @param {WasteBalanceLedgerId} ledgerId
 * @param {SummaryLogRowStateEntry} entry
 * @param {SummaryLogFileId} summaryLogId
 * @returns {SummaryLogRowStateInsert}
 */
const toCandidate = (ledgerId, entry, summaryLogId) =>
  validateSummaryLogRowStateInsert({
    ...ledgerId,
    wasteRecordType: entry.wasteRecordType,
    rowId: entry.rowId,
    processingType: entry.processingType,
    data: entry.data,
    ...(entry.link && { link: entry.link }),
    classification: entry.classification,
    summaryLogIds: [summaryLogId]
  })

/**
 * @param {SummaryLogRowState[]} storage
 * @param {WasteBalanceLedgerId} ledgerId
 * @param {SummaryLogRowStateInsert[]} candidates
 * @param {SummaryLogFileId} summaryLogId
 */
const assertOneStatePerRow = (storage, ledgerId, candidates, summaryLogId) => {
  const held = [
    ...rowStatesForSummaryLog(storage, ledgerId, summaryLogId),
    ...candidates
  ]
  const conflicting = candidates.find((candidate) =>
    held.some(
      (state) =>
        matchesRowIdentity(state, candidate) &&
        !matchesCommittedState(state, candidate)
    )
  )
  if (conflicting) {
    throw new SummaryLogRowStateConflictError(summaryLogId, conflicting)
  }
}

/**
 * @param {SummaryLogRowState[]} storage
 * @param {SummaryLogRowStateInsert} candidate
 * @param {SummaryLogFileId} summaryLogId
 */
const upsertOne = (storage, candidate, summaryLogId) => {
  const match = storage.find((doc) => matchesCommittedState(doc, candidate))

  if (!match) {
    storage.push({ id: randomUUID(), ...structuredClone(candidate) })
    return
  }
  if (!match.summaryLogIds.includes(summaryLogId)) {
    match.summaryLogIds.push(summaryLogId)
  }
}

/**
 * @param {LaggingStore<SummaryLogRowState[]>} store
 * @returns {import('./port.js').SummaryLogRowStatesRepository}
 */
const repositoryOver = (store) => ({
  /**
   * @param {WasteBalanceLedgerId} ledgerId
   * @param {SummaryLogRowStateEntry[]} summaryLogRowStates
   * @param {SummaryLogFileId} summaryLogId
   */
  upsertSummaryLogRowStates: async (
    ledgerId,
    summaryLogRowStates,
    summaryLogId
  ) => {
    const candidates = summaryLogRowStates.map((entry) =>
      toCandidate(ledgerId, entry, summaryLogId)
    )
    assertOneStatePerRow(store.primary, ledgerId, candidates, summaryLogId)
    store.write((primary) =>
      candidates.forEach((candidate) =>
        upsertOne(primary, candidate, summaryLogId)
      )
    )
  },

  /**
   * @param {WasteBalanceLedgerId} ledgerId
   * @param {SummaryLogFileId} summaryLogId
   */
  findWasteRecordStatesForSummaryLog: async (ledgerId, summaryLogId) =>
    rowStatesForSummaryLog(store.secondary(), ledgerId, summaryLogId).map(
      toWasteRecordState
    ),

  /**
   * @param {WasteBalanceLedgerId} ledgerId
   * @param {SummaryLogFileId} summaryLogId
   * @param {PeriodFilter} filter
   */
  findWasteRecordStatesInPeriod: async (ledgerId, summaryLogId, filter) =>
    rowStatesForSummaryLog(store.secondary(), ledgerId, summaryLogId)
      .filter(isInPeriod(filter))
      .map(toWasteRecordState),

  /**
   * @param {OrganisationNumber} organisationNumber
   * @param {RegistrationNumber} registrationNumber
   * @param {SummaryLogFileId} fileId
   */
  findRowStatesForSummaryLogFile: async (
    organisationNumber,
    registrationNumber,
    fileId
  ) =>
    rowStatesForSummaryLogFile(
      store.secondary(),
      organisationNumber,
      registrationNumber,
      fileId
    ),

  /**
   * @param {WasteBalanceLedgerId} ledgerId
   * @param {SummaryLogFileId} summaryLogId
   * @param {{ wasteRecordType: string, rowIds: string[] }} rows
   */
  findRowStatesInSummaryLog: async (
    ledgerId,
    summaryLogId,
    { wasteRecordType, rowIds }
  ) =>
    rowStatesForSummaryLog(store.secondary(), ledgerId, summaryLogId).filter(
      (doc) =>
        doc.wasteRecordType === wasteRecordType && rowIds.includes(doc.rowId)
    ),

  /**
   * @param {SummaryLogFileId[]} summaryLogIds
   */
  streamRowStatesForSummaryLogs: async function* (summaryLogIds) {
    yield* submittedRowStatesForSummaryLogs(store.secondary(), summaryLogIds)
  },

  /**
   * @param {WasteBalanceLedgerId} ledgerId
   * @param {SummaryLogFileId} summaryLogId
   * @param {{ wasteRecordType: string, dataFields: readonly string[] }} rows
   */
  streamRowDataInSummaryLog: async function* (
    ledgerId,
    summaryLogId,
    { wasteRecordType, dataFields }
  ) {
    for (const doc of rowStatesForSummaryLog(
      store.secondary(),
      ledgerId,
      summaryLogId
    )) {
      if (doc.wasteRecordType === wasteRecordType) {
        yield {
          rowId: doc.rowId,
          data: Object.fromEntries(
            dataFields
              .filter((field) => Object.hasOwn(doc.data, field))
              .map((field) => [field, doc.data[field]])
          )
        }
      }
    }
  }
})

/**
 * @param {SummaryLogRowState[]} [initialSummaryLogRowStates]
 * @param {LaggingStores} [laggingStores] - the test's lagging stores, which it
 *   releases. Without them, the repository makes its own, which nothing
 *   releases.
 * @returns {import('./port.js').SummaryLogRowStatesRepositoryFactory}
 */
export const createInMemorySummaryLogRowStatesRepository = (
  initialSummaryLogRowStates = [],
  laggingStores = createLaggingStores()
) => {
  const store = laggingStores.createStore(initialSummaryLogRowStates)

  return () => repositoryOver(store)
}
