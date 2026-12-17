/** @import { Collection, Db } from 'mongodb' */

import {
  LOGGING_EVENT_ACTIONS,
  LOGGING_EVENT_CATEGORIES
} from '#common/enums/index.js'
import { logger } from '#common/helpers/logging/logger.js'

export const ONE_STATE_PER_ROW_INDEX_NAME = 'one_state_per_row_per_summary_log'

/** @type {Record<string, 1>} */
const ONE_STATE_PER_ROW_INDEX_KEY = {
  organisationNumber: 1,
  registrationNumber: 1,
  accreditationNumber: 1,
  year: 1,
  wasteRecordType: 1,
  rowId: 1,
  summaryLogIds: 1
}

// MongoDB also gives these for a stored index of the same name with a different
// key, which prepareIndex refuses.
const ALREADY_PREPARED_OR_UNIQUE_ERRORS = new Set([
  'IndexOptionsConflict',
  'IndexKeySpecsConflict'
])

const NO_INDEX_WITH_KEY_ERROR = 'IndexNotFound'

export const DUPLICATES_STORED_ERROR = 'CannotConvertIndexToUnique'

// MongoDB gives this general code when another command changes the index
// during the conversion. The only change another instance's set-up makes then
// is to make the index unique, so a second attempt finds that done.
const INDEX_MODIFIED_ERROR = 'CommandFailed'

/** @param {Collection} collection */
const buildIndex = async (collection) => {
  try {
    await collection.createIndex(
      ONE_STATE_PER_ROW_INDEX_KEY,
      { name: ONE_STATE_PER_ROW_INDEX_NAME },
      undefined
    )
  } catch (error) {
    if (!ALREADY_PREPARED_OR_UNIQUE_ERRORS.has(error.codeName)) {
      throw error
    }
  }
}

/**
 * Names the index by its key, so that MongoDB finds none when the stored index
 * has a different one.
 *
 * @param {Db} db
 * @param {Collection} collection
 */
const prepareIndex = async (db, collection) => {
  try {
    await db.command({
      collMod: collection.collectionName,
      index: { keyPattern: ONE_STATE_PER_ROW_INDEX_KEY, prepareUnique: true }
    })
  } catch (error) {
    if (error.codeName !== NO_INDEX_WITH_KEY_ERROR) {
      throw error
    }
    throw new Error(
      `Index ${ONE_STATE_PER_ROW_INDEX_NAME} is stored with a different key. Rename the index whenever its key changes.`,
      { cause: error }
    )
  }
}

/**
 * @param {Db} db
 * @param {Collection} collection
 * @returns {Promise<number>} How many cases MongoDB listed of one row holding
 *   more than one state under one summary log. It cuts a very long list short,
 *   so there may be more. The index is unique when this is 0.
 */
const makeIndexUnique = async (db, collection) => {
  try {
    await db.command({
      collMod: collection.collectionName,
      index: { name: ONE_STATE_PER_ROW_INDEX_NAME, unique: true }
    })
    return 0
  } catch (error) {
    if (error.codeName === DUPLICATES_STORED_ERROR) {
      return error.errorResponse.violations.length
    }
    throw error
  }
}

/**
 * @param {Db} db
 * @param {Collection} collection
 */
const makeIndexUniqueAmongInstances = async (db, collection) => {
  try {
    return await makeIndexUnique(db, collection)
  } catch (error) {
    if (error.codeName !== INDEX_MODIFIED_ERROR) {
      throw error
    }
    return makeIndexUnique(db, collection)
  }
}

/**
 * Sets up the index that refuses a second state for a row in a summary log.
 *
 * Building it as unique would fail, and stop the server starting, if a row
 * already held two states. So it is built without uniqueness, then prepared,
 * which refuses every new duplicate, then made unique if no duplicate is
 * stored. The log line says which of the two it ended as.
 *
 * @param {Db} db
 * @param {Collection} collection
 */
export const ensureOneStatePerRowIndex = async (db, collection) => {
  await buildIndex(collection)
  await prepareIndex(db, collection)
  const duplicates = await makeIndexUniqueAmongInstances(db, collection)

  if (duplicates > 0) {
    logger.warn({
      message: `Index ${ONE_STATE_PER_ROW_INDEX_NAME} refuses new duplicates but is not unique yet. Cases of one row holding more than one state under one summary log: at least ${duplicates}`,
      event: {
        category: LOGGING_EVENT_CATEGORIES.DB,
        action: LOGGING_EVENT_ACTIONS.PROCESS_FAILURE,
        reference: ONE_STATE_PER_ROW_INDEX_NAME
      }
    })
    return
  }

  logger.info({
    message: `Index ${ONE_STATE_PER_ROW_INDEX_NAME} is unique`,
    event: {
      category: LOGGING_EVENT_CATEGORIES.DB,
      action: LOGGING_EVENT_ACTIONS.PROCESS_SUCCESS,
      reference: ONE_STATE_PER_ROW_INDEX_NAME
    }
  })
}
