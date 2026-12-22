import { MongoServerError } from 'mongodb'

import { FROM_PRIMARY } from '#common/helpers/from-primary.js'

/** @import { Collection, Db, WithId } from 'mongodb' */
/** @import { Application, CounterpartCopy, DecisionKey, OrsIdMove, OverseasSiteMatchDecision, OverseasSiteMatchDecisionsRepository, OverseasSiteMatchDecisionsRepositoryFactory, OverseasSiteRecord } from './port.js' */

export const OVERSEAS_SITE_MATCH_DECISIONS_COLLECTION_NAME =
  'overseas-site-match-decisions'

/** @param {DecisionKey} key */
const keyFilter = ({ organisationNumber, registrationNumber, orsId }) => ({
  organisationNumber,
  registrationNumber,
  orsId
})

const DUPLICATE_KEY = 11000

/**
 * No two decisions choose one copy. A decision that chooses none, or has not
 * decided yet, is left out.
 */
const CHOSEN_COPY_INDEX = {
  keys: {
    'counterpart.year': 1,
    'counterpart.applicationReference': 1,
    'counterpart.siteId': 1
  },
  options: {
    name: 'chosenCopy',
    unique: true,
    partialFilterExpression: { 'counterpart.0': { $exists: true } }
  }
}

/**
 * @param {unknown} error
 * @returns {error is MongoServerError}
 */
const isDuplicate = (error) =>
  error instanceof MongoServerError && error.code === DUPLICATE_KEY

/**
 * Whether the error is a duplicate on the chosen copy index rather than on the
 * site's key.
 *
 * @param {unknown} error
 */
const isChosenCopyDuplicate = (error) =>
  isDuplicate(error) &&
  error.message.includes(`index: ${CHOSEN_COPY_INDEX.options.name} `)

/**
 * A site's record as stored. A site no person decided has no decision fields,
 * a stored decision may have no reason, and a record may hold fields the
 * conversion leaves out.
 *
 * @typedef {DecisionKey
 *   & Partial<Omit<OverseasSiteMatchDecision, keyof DecisionKey>>
 *   & { application?: Application, earlierApplications?: Application[] }} StoredDecision
 */

/** Only a site a person decided has a decision to change or remove. */
const DECIDED = { decidedBy: { $exists: true } }

/** The fields that hold a person's decision. */
const DECISION_FIELDS = /** @type {const} */ ({
  counterpart: '',
  reason: '',
  decidedBy: '',
  decidedAt: ''
})

/** @param {CounterpartCopy} copy */
const toCopy = ({ year, applicationReference, siteId }) => ({
  year,
  applicationReference,
  siteId
})

/** @param {OrsIdMove} move */
const toMove = ({ copy, from, to, picked }) => ({
  copy: toCopy(copy),
  from,
  to,
  ...(picked === undefined ? {} : { picked })
})

/**
 * @param {Application} application
 * @returns {Application}
 */
const toApplication = (application) => ({
  ...application,
  moves: application.moves.map(toMove)
})

/**
 * @param {WithId<StoredDecision>} document
 * @returns {OverseasSiteRecord}
 */
const toRecord = ({
  organisationNumber,
  registrationNumber,
  orsId,
  counterpart = null,
  reason = '',
  decidedBy,
  decidedAt,
  application,
  earlierApplications
}) => {
  const key = { organisationNumber, registrationNumber, orsId }
  const earlier = earlierApplications
    ? { earlierApplications: earlierApplications.map(toApplication) }
    : {}
  if (!decidedBy || !decidedAt) {
    return {
      ...key,
      application: toApplication(/** @type {Application} */ (application)),
      ...earlier
    }
  }
  return {
    ...key,
    counterpart: counterpart === null ? null : counterpart.map(toCopy),
    reason,
    decidedBy,
    decidedAt,
    ...(application ? { application: toApplication(application) } : {}),
    ...earlier
  }
}

/** @typedef {Collection<StoredDecision>} DecisionCollection */

/**
 * @param {DecisionCollection} collection
 * @returns {OverseasSiteMatchDecisionsRepository['create']}
 */
const createIn = (collection) => async (decision) => {
  try {
    await collection.updateOne(
      { ...keyFilter(decision), decidedBy: { $exists: false } },
      { $set: { ...decision } },
      { upsert: true }
    )
    return { outcome: 'created' }
  } catch (error) {
    if (isChosenCopyDuplicate(error)) {
      return { outcome: 'counterpart-already-chosen' }
    }
    if (isDuplicate(error)) {
      return { outcome: 'decision-exists' }
    }
    throw error
  }
}

/**
 * @param {DecisionCollection} collection
 * @returns {OverseasSiteMatchDecisionsRepository['change']}
 */
const changeIn = (collection) => async (key, change) => {
  try {
    const document = await collection.findOneAndUpdate(
      { ...keyFilter(key), ...DECIDED },
      { $set: change },
      { returnDocument: 'after' }
    )
    return document
      ? {
          outcome: 'changed',
          decision: /** @type {OverseasSiteMatchDecision} */ (
            toRecord(document)
          )
        }
      : { outcome: 'no-decision' }
  } catch (error) {
    if (isChosenCopyDuplicate(error)) {
      return { outcome: 'counterpart-already-chosen' }
    }
    throw error
  }
}

/**
 * @param {DecisionCollection} collection
 * @returns {OverseasSiteMatchDecisionsRepository['remove']}
 */
const removeFrom = (collection) => async (key) => {
  const deleted = await collection.deleteOne({
    ...keyFilter(key),
    ...DECIDED,
    application: { $exists: false }
  })
  if (deleted.deletedCount > 0) {
    return { removed: true }
  }
  const updated = await collection.updateOne(
    { ...keyFilter(key), ...DECIDED },
    { $unset: DECISION_FIELDS }
  )
  return { removed: updated.modifiedCount > 0 }
}

/**
 * The update that gives a site an application, in one step, so that no
 * application from another request is lost.
 *
 * @param {Application} application
 */
const recordingOf = (application) => [
  {
    $set: {
      earlierApplications: {
        $cond: [
          {
            $in: [
              { $ifNull: ['$application.requestId', null] },
              [null, application.requestId]
            ]
          },
          '$earlierApplications',
          {
            $concatArrays: [
              { $ifNull: ['$earlierApplications', []] },
              ['$application']
            ]
          }
        ]
      }
    }
  },
  { $set: { application: { $literal: application } } }
]

/**
 * Creates the collection's unique key index, then returns the repository
 * factory.
 *
 * @param {Db} db
 * @returns {Promise<OverseasSiteMatchDecisionsRepositoryFactory>}
 */
export const createMongoOverseasSiteMatchDecisionsRepository = async (db) => {
  /** @type {DecisionCollection} */
  const collection = db.collection(
    OVERSEAS_SITE_MATCH_DECISIONS_COLLECTION_NAME
  )
  await collection.createIndex(
    { organisationNumber: 1, registrationNumber: 1, orsId: 1 },
    { unique: true },
    undefined
  )
  await collection.createIndex(
    CHOSEN_COPY_INDEX.keys,
    CHOSEN_COPY_INDEX.options,
    undefined
  )

  return () => ({
    create: createIn(collection),

    change: changeIn(collection),

    find: async (key) => {
      const document = await collection.findOne(keyFilter(key), FROM_PRIMARY)
      return document ? toRecord(document) : null
    },

    remove: removeFrom(collection),

    list: async () => {
      const documents = await collection
        .find({}, FROM_PRIMARY)
        .sort({ registrationNumber: 1, orsId: 1 })
        .toArray()
      return documents.map(toRecord)
    },

    recordApplication: async (key, application) => {
      const document = await collection.findOneAndUpdate(
        keyFilter(key),
        recordingOf(application),
        { upsert: true, returnDocument: 'after' }
      )
      return toRecord(/** @type {WithId<StoredDecision>} */ (document))
    }
  })
}
