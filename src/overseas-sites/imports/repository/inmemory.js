import { createLaggingStores } from '#common/helpers/lagging-store.js'
import { portAdapter } from '#plugins/port-adapter.js'
import {
  calculateOrsImportExpiresAt,
  isOrsImportStatusTerminal
} from '../../domain/import-status.js'

/** @import { OrsImport, OrsImportsRepositoryFactory } from './port.js' */

/** @import { LaggingStore, LaggingStores } from '#common/helpers/lagging-store.js' */

/** @typedef {LaggingStore<Map<string, OrsImport>>} Storage */

/**
 * Changes the import the primary holds under `id`, if there is one, and
 * stamps it as updated.
 *
 * @param {Storage} storage
 * @param {string} id
 * @param {(doc: OrsImport) => void} change
 */
const updateImport = (storage, id, change) =>
  storage.write((primary) => {
    const doc = primary.get(id)
    if (doc) {
      change(doc)
      doc.updatedAt = new Date().toISOString()
    }
  })

/**
 * Create an in-memory ORS imports repository, whose reads lag every write as
 * reads from a MongoDB secondary do.
 *
 * @param {LaggingStores} [laggingStores] - the test's lagging stores, which it
 *   releases to let the reads catch up
 * @returns {OrsImportsRepositoryFactory}
 */
export function createInMemoryOrsImportsRepository(
  laggingStores = createLaggingStores()
) {
  /** @type {Storage} */
  const storage = laggingStores.createStore(new Map())

  return () => ({
    async create(importDoc) {
      const now = new Date().toISOString()
      const expiresAt = calculateOrsImportExpiresAt(importDoc.status)
      const doc = {
        ...structuredClone(importDoc),
        createdAt: now,
        updatedAt: now,
        expiresAt
      }
      storage.write((primary) => primary.set(doc._id, structuredClone(doc)))
      return structuredClone(doc)
    },

    async findById(id) {
      const doc = storage.secondary().get(id)
      return doc ? structuredClone(doc) : null
    },

    async updateStatus(id, status) {
      const doc = storage.primary.get(id)
      if (!doc || isOrsImportStatusTerminal(doc.status)) {
        return false
      }
      updateImport(storage, id, (stored) => {
        stored.status = status
        stored.expiresAt = calculateOrsImportExpiresAt(status)
      })
      return true
    },

    async addFiles(id, files) {
      updateImport(storage, id, (doc) => {
        doc.files.push(...files.map((f) => structuredClone(f)))
      })
    },

    async recordFileResult(id, fileIndex, result) {
      if (!storage.primary.get(id)?.files[fileIndex]) {
        return
      }
      updateImport(storage, id, (doc) => {
        doc.files[fileIndex].result = structuredClone(result)
      })
    }
  })
}

/**
 * The in-memory adapter for the ORS imports repository, which the test server
 * registers.
 */
/** @param {LaggingStores} [laggingStores] */
export function createInMemoryOrsImportsRepositoryPlugin(laggingStores) {
  const repository = createInMemoryOrsImportsRepository(laggingStores)()

  return portAdapter({
    provides: 'orsImportsRepository',
    needs: [],
    build: () => () => repository
  })
}
