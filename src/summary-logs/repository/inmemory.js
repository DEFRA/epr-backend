import {
  LOGGING_EVENT_ACTIONS,
  LOGGING_EVENT_CATEGORIES
} from '#common/enums/event.js'
import {
  SUMMARY_LOG_FAILURE_STATUS,
  SUMMARY_LOG_STATUS
} from '#domain/summary-logs/status.js'
import Boom from '@hapi/boom'
import { createLaggingStore, settled } from '#common/helpers/lagging-store.js'
import { readAtMinimumVersion } from '#common/helpers/polling/read-at-minimum-version.js'
import { parseSummaryLogUri } from './parse-uri.js'
import { keyedBy, submittedKeyedBy } from './natural-keys.js'
import { readStoredSummaryLog } from './stored-accreditation.js'
import {
  validateId,
  validateSummaryLogInsert,
  validateSummaryLogKey,
  validateSummaryLogUpdate
} from './validation.js'

const FAILURE_STATUS = new Set(SUMMARY_LOG_FAILURE_STATUS)

/**
 * The secondary catches up on the next tick, so a version that has not
 * arrived within this budget never will.
 */
const CONSISTENCY_BUDGET = { budgetMs: 25, firstWaitMs: 1 }

/** @param {LaggingStore<SummaryLogStore>} store */
const insert = (store) => async (id, summaryLog) => {
  const validatedId = validateId(id)
  const validatedSummaryLog = validateSummaryLogInsert(summaryLog)

  if (store.primary.has(validatedId)) {
    throw Boom.conflict(`Summary log with id ${validatedId} already exists`)
  }

  store.write((primary) =>
    primary.set(validatedId, {
      version: 1,
      summaryLog: structuredClone(validatedSummaryLog)
    })
  )
}

/** @param {LaggingStore<SummaryLogStore>} store */
const update = (store, logger) => async (id, version, updates) => {
  const validatedId = validateId(id)
  const validatedUpdates = validateSummaryLogUpdate(updates)
  const existing = store.primary.get(validatedId)

  if (!existing) {
    throw Boom.notFound(`Summary log with id ${validatedId} not found`)
  }

  if (existing.version !== version) {
    const conflictError = new Error(
      `Version conflict: attempted to update with version ${version} but current version is ${existing.version}`
    )
    logger.error({
      err: conflictError,
      message: `Version conflict detected for summary log ${validatedId}`,
      event: {
        category: LOGGING_EVENT_CATEGORIES.DB,
        action: LOGGING_EVENT_ACTIONS.VERSION_CONFLICT_DETECTED,
        reference: validatedId
      }
    })
    throw Boom.conflict(conflictError.message)
  }

  const written = existing.version + 1
  store.write((primary) =>
    primary.set(validatedId, {
      version: written,
      summaryLog: structuredClone({
        ...existing.summaryLog,
        ...validatedUpdates
      })
    })
  )
  return written
}

/**
 * @param {SummaryLogId} id
 * @param {StoredSummaryLog} summaryLog
 */
const fromStored = (id, summaryLog) =>
  readStoredSummaryLog(id, structuredClone(summaryLog))

/**
 * @param {SummaryLogId} id
 * @param {StoredVersion | undefined} doc
 * @returns {SummaryLogVersion | null}
 */
const toVersion = (id, doc) =>
  doc
    ? { version: doc.version, summaryLog: fromStored(id, doc.summaryLog) }
    : null

/**
 * @param {SummaryLogStore} secondary
 * @param {SummaryLogFileId} fileId
 * @returns {[SummaryLogId, StoredVersion] | []}
 */
const holdingFile = (secondary, fileId) =>
  [...secondary].find(([, held]) => held?.summaryLog?.file?.id === fileId) ?? []

/**
 * Reads the summary log at `minimumVersion` or later, as `readAtMinimumVersion`
 * does. Each read at a minimum version first lets the store catch up, so a
 * retry never runs ahead of the catch-up, however long the event loop is
 * blocked. A read with no minimum version still lags.
 *
 * @param {LaggingStore<SummaryLogStore>} store
 */
const findById =
  (store) =>
  /**
   * @param {SummaryLogId} id
   * @param {number} [minimumVersion]
   */
  async (id, minimumVersion) => {
    const validatedId = validateId(id)
    const findInSecondary = () =>
      toVersion(validatedId, store.secondary().get(validatedId))

    return minimumVersion === undefined
      ? findInSecondary()
      : readAtMinimumVersion(
          async () => {
            await settled()
            return findInSecondary()
          },
          minimumVersion,
          CONSISTENCY_BUDGET
        )
  }

/** @param {LaggingStore<SummaryLogStore>} store */
const findByFileId =
  (store) => async (/** @type {SummaryLogFileId} */ fileId) => {
    const [id, doc] = holdingFile(store.secondary(), validateId(fileId))
    return id ? toVersion(id, doc) : null
  }

/**
 * @import { SummaryLogStatus } from '#domain/summary-logs/status.js'
 * @import { SummaryLogKey } from '#domain/summary-logs/numbers.js'
 * @import { Year } from '#common/helpers/dates/year.js'
 * @import { SummaryLogVersion, SummaryLogWithId } from './port.js'
 * @import { SummaryLogFileId, SummaryLogId } from '#domain/summary-logs/ids.js'
 *
 * @import { StoredSummaryLog } from './port.js'
 * @import { LaggingStore } from '#common/helpers/lagging-store.js'
 *
 * @typedef {{ version: number, summaryLog: StoredSummaryLog }} StoredVersion
 * @typedef {Map<SummaryLogId, StoredVersion>} SummaryLogStore
 * @typedef {(summaryLog: StoredSummaryLog) => boolean} SummaryLogMatch
 */

/**
 * @param {SummaryLogStore} secondary
 * @param {SummaryLogMatch} matches
 * @returns {SummaryLogWithId | null}
 */
const latestSubmitted = (secondary, matches) => {
  /** @type {{ id: SummaryLogId, doc: StoredVersion, submittedAt: string } | null} */
  let latest = null

  for (const [id, doc] of secondary) {
    if (doc.summaryLog.status === 'submitted' && matches(doc.summaryLog)) {
      const submittedAt = /** @type {string} */ (doc.summaryLog.submittedAt)

      // Return the most recently submitted summary log
      if (
        latest === null ||
        submittedAt.localeCompare(latest.submittedAt) > 0
      ) {
        latest = { id, doc, submittedAt }
      }
    }
  }

  if (!latest) {
    return null
  }

  return {
    id: latest.id,
    version: latest.doc.version,
    summaryLog: fromStored(latest.id, latest.doc.summaryLog)
  }
}

/** @type {Set<SummaryLogStatus>} */
const TERMINAL_STATUS = new Set([
  SUMMARY_LOG_STATUS.SUBMITTED,
  ...SUMMARY_LOG_FAILURE_STATUS
])

/**
 * Submitted and failed summary logs, newest upload first.
 *
 * @param {SummaryLogStore} secondary
 * @param {SummaryLogMatch} matches
 * @returns {SummaryLogWithId[]}
 */
const uploads = (secondary, matches) => {
  const found = []

  for (const [id, doc] of secondary) {
    const { summaryLog } = doc
    if (TERMINAL_STATUS.has(summaryLog.status) && matches(summaryLog)) {
      found.push({
        id,
        version: doc.version,
        summaryLog: fromStored(id, summaryLog),
        _uploadedAt: summaryLog.submittedAt ?? summaryLog.createdAt
      })
    }
  }

  found.sort((a, b) => b._uploadedAt.localeCompare(a._uploadedAt))

  return found.map(({ _uploadedAt: _u, ...rest }) => rest)
}

/**
 * @param {SummaryLogKey['accreditationNumber']} accreditationNumber
 * @returns {SummaryLogMatch}
 */
const matchesAccreditation = (accreditationNumber) => (summaryLog) =>
  accreditationNumber === undefined ||
  summaryLog.accreditationNumber === accreditationNumber

/**
 * @param {SummaryLogKey['year']} year
 * @returns {SummaryLogMatch}
 */
const matchesYear = (year) => (summaryLog) =>
  year === undefined || summaryLog.year === year

/**
 * @param {SummaryLogKey} key
 * @returns {SummaryLogMatch}
 */
const matchesKey = (key) => {
  const { organisationNumber, registrationNumber, accreditationNumber, year } =
    validateSummaryLogKey(key)
  return (summaryLog) =>
    summaryLog.organisationNumber === organisationNumber &&
    summaryLog.registrationNumber === registrationNumber &&
    matchesAccreditation(accreditationNumber)(summaryLog) &&
    matchesYear(year)(summaryLog)
}

/** @param {LaggingStore<SummaryLogStore>} store */
const findLatestSubmitted =
  (store) =>
  /** @param {SummaryLogKey} key */
  async (key) => {
    const found = latestSubmitted(store.secondary(), matchesKey(key))
    return found && submittedKeyedBy(key)(found)
  }

/** @param {LaggingStore<SummaryLogStore>} store */
const findAll =
  (store) =>
  /** @param {SummaryLogKey} key */
  async (key) =>
    uploads(store.secondary(), matchesKey(key)).map(keyedBy(key))

const findAllSummaryLogStatsByRegistration =
  (store) =>
  /** @param {Year} year */
  async (year) => {
    const statsMap = Array.from(store.secondary().values())
      .filter(({ summaryLog }) => summaryLog.year === year)
      .reduce((acc, { summaryLog: doc }) => {
        const { organisationNumber, registrationNumber, status } = doc
        const key = `${organisationNumber}:${registrationNumber}`

        const group = acc.get(key) || {
          organisationNumber,
          registrationNumber,
          lastSuccessful: null,
          lastFailed: null,
          successfulCount: 0,
          failedCount: 0
        }

        const prefix = FAILURE_STATUS.has(status) ? 'failed' : 'successful'
        const dateKey = prefix === 'failed' ? 'lastFailed' : 'lastSuccessful'
        group[`${prefix}Count`]++
        const dateField = prefix === 'successful' ? 'submittedAt' : 'createdAt'
        if (!group[dateKey] || doc[dateField] > group[dateKey]) {
          group[dateKey] = doc[dateField]
        }

        return acc.set(key, group)
      }, new Map())

    return Array.from(statsMap.values(), (stats) => ({
      ...stats,
      lastSuccessful: stats.lastSuccessful
        ? new Date(stats.lastSuccessful)
        : null,
      lastFailed: stats.lastFailed ? new Date(stats.lastFailed) : null
    }))
  }

const SIXTY_SECONDS = 60

/**
 * @param {SummaryLogVersion | null} found
 * @param {string} reference
 */
const signDownload = (found, reference) => {
  const file = found?.summaryLog.file
  if (!file || !('uri' in file)) {
    throw Boom.notFound('Summary log file not found')
  }

  const { Bucket, Key } = parseSummaryLogUri(file.uri, reference)
  const url = `https://${Bucket}.test/${Key}/download`
  const expiresAt = new Date(Date.now() + SIXTY_SECONDS * 1000).toISOString()

  return {
    url,
    expiresAt,
    accreditationNumber: found.summaryLog.accreditationNumber
  }
}

/** @param {LaggingStore<SummaryLogStore>} store */
const getDownloadUrl = (store) => async (summaryLogId) =>
  signDownload(await findById(store)(summaryLogId), validateId(summaryLogId))

/** @param {LaggingStore<SummaryLogStore>} store */
const getDownloadUrlByFileId = (store) => async (fileId) =>
  signDownload(await findByFileId(store)(fileId), validateId(fileId))

/**
 * Whether `candidate` collides with `subject` for the submitting-lock check:
 * same registration, already submitting, and the same year and accreditation.
 */
const collidesOnSubmittingLock = (candidate, subject) =>
  candidate.organisationNumber === subject.organisationNumber &&
  candidate.registrationNumber === subject.registrationNumber &&
  candidate.status === 'submitting' &&
  candidate.year === subject.year &&
  candidate.accreditationNumber === subject.accreditationNumber

const transitionToSubmittingExclusive = (store) => async (logId) => {
  const validatedId = validateId(logId)
  const existing = store.primary.get(validatedId)

  // Verify summary log exists
  if (!existing) {
    throw Boom.notFound(`Summary log with id ${validatedId} not found`)
  }

  // Verify summary log is in validated status
  if (existing.summaryLog.status !== 'validated') {
    throw Boom.conflict(
      `Summary log must be validated before submission. Current status: ${existing.summaryLog.status}`
    )
  }

  // Pre-check: is another log for the same registration/year/accreditation
  // already submitting? Read from the primary (strong consistency) - in
  // single-threaded JS, true race conditions can't occur like they can in
  // MongoDB with network I/O interleaving.
  for (const [id, doc] of store.primary) {
    if (
      id !== validatedId &&
      collidesOnSubmittingLock(doc.summaryLog, existing.summaryLog)
    ) {
      return { success: false }
    }
  }

  // Transition to submitting
  const updatedSummaryLog = {
    ...existing.summaryLog,
    status: 'submitting',
    submittedAt: new Date().toISOString()
  }
  const newVersion = existing.version + 1

  store.write((primary) =>
    primary.set(validatedId, {
      version: newVersion,
      summaryLog: structuredClone(updatedSummaryLog)
    })
  )

  return {
    success: true,
    summaryLog: fromStored(validatedId, updatedSummaryLog),
    version: newVersion
  }
}

/**
 * Create an in-memory summary logs repository, whose reads lag every write as
 * reads from a MongoDB secondary do.
 *
 * @returns {import('./port.js').SummaryLogsRepositoryFactory}
 */
export const createInMemorySummaryLogsRepository = () => {
  /** @type {LaggingStore<SummaryLogStore>} */
  const store = createLaggingStore(new Map())

  return (logger) => ({
    insert: insert(store),
    update: update(store, logger),
    findById: findById(store),
    findByFileId: findByFileId(store),
    findLatestSubmitted: findLatestSubmitted(store),
    findAll: findAll(store),
    findAllSummaryLogStatsByRegistration:
      findAllSummaryLogStatsByRegistration(store),
    transitionToSubmittingExclusive: transitionToSubmittingExclusive(store),
    getDownloadUrl: getDownloadUrl(store),
    getDownloadUrlByFileId: getDownloadUrlByFileId(store)
  })
}
