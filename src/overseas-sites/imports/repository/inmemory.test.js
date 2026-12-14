import Hapi from '@hapi/hapi'
import { describe, it, expect, beforeEach } from 'vitest'

/** @import { ServerApp } from '#common/hapi-types.js' */
/** @import { OrsImportsRepository } from './port.js' */
/** @import { LaggingStores } from '#common/helpers/lagging-store.js' */

import {
  createInMemoryOrsImportsRepository,
  createInMemoryOrsImportsRepositoryPlugin
} from './inmemory.js'
import { ORS_IMPORT_STATUS } from '../../domain/import-status.js'
import { createLaggingStores } from '#common/helpers/lagging-store.js'

/**
 * Creates the import a test needs and waits until it can be read.
 * @param {OrsImportsRepository} repository
 * @param {LaggingStores} laggingStores - the test's lagging stores, which
 *   hold the repository's store
 * @param {Parameters<OrsImportsRepository['create']>[0]} importDoc
 */
const seedImport = async (repository, laggingStores, importDoc) => {
  await repository.create(importDoc)
  await laggingStores.settled()
}

describe('In-memory ORS imports repository', () => {
  let repository
  /** @type {LaggingStores} */
  let laggingStores

  beforeEach(() => {
    laggingStores = createLaggingStores()
    const factory = createInMemoryOrsImportsRepository(laggingStores)
    repository = factory()
  })

  describe('create', () => {
    it('stores and returns the import with timestamps', async () => {
      const result = await repository.create({
        _id: 'import-1',
        status: ORS_IMPORT_STATUS.PREPROCESSING,
        files: [{ fileId: 'f1', fileName: 'a.xlsx', s3Uri: 's3://bucket/f1' }]
      })

      expect(result._id).toBe('import-1')
      expect(result.status).toBe(ORS_IMPORT_STATUS.PREPROCESSING)
      expect(result.files).toHaveLength(1)
      expect(result.createdAt).toBeDefined()
      expect(result.updatedAt).toBeDefined()
    })

    it('sets expiresAt on create', async () => {
      const result = await repository.create({
        _id: 'import-ttl',
        status: ORS_IMPORT_STATUS.PREPROCESSING,
        files: []
      })

      expect(result.expiresAt).toBeInstanceOf(Date)
    })

    it('sets expiresAt to null for COMPLETED status', async () => {
      const result = await repository.create({
        _id: 'import-ttl-completed',
        status: ORS_IMPORT_STATUS.COMPLETED,
        files: []
      })

      expect(result.expiresAt).toBeNull()
    })
  })

  describe('findById', () => {
    it('returns the import document', async () => {
      await seedImport(repository, laggingStores, {
        _id: 'import-1',
        status: ORS_IMPORT_STATUS.PREPROCESSING,
        files: []
      })

      const found = await repository.findById('import-1')
      expect(found._id).toBe('import-1')
    })

    it('returns null when not found', async () => {
      const found = await repository.findById('nonexistent')
      expect(found).toBeNull()
    })
  })

  describe('updateStatus', () => {
    it('returns false when updating status of nonexistent import', async () => {
      const result = await repository.updateStatus(
        'nonexistent',
        ORS_IMPORT_STATUS.PROCESSING
      )

      expect(result).toBe(false)
      await laggingStores.settled()
      const found = await repository.findById('nonexistent')
      expect(found).toBeNull()
    })

    it('updates the status and returns true', async () => {
      await repository.create({
        _id: 'import-1',
        status: ORS_IMPORT_STATUS.PREPROCESSING,
        files: []
      })

      const result = await repository.updateStatus(
        'import-1',
        ORS_IMPORT_STATUS.PROCESSING
      )

      expect(result).toBe(true)
      await laggingStores.settled()
      const after = await repository.findById('import-1')
      expect(after.status).toBe(ORS_IMPORT_STATUS.PROCESSING)
      expect(after.updatedAt).toBeDefined()
    })

    it('updates expiresAt when status changes', async () => {
      await repository.create({
        _id: 'import-1',
        status: ORS_IMPORT_STATUS.PREPROCESSING,
        files: []
      })

      await repository.updateStatus('import-1', ORS_IMPORT_STATUS.COMPLETED)
      await laggingStores.settled()

      const after = await repository.findById('import-1')
      expect(after.expiresAt).toBeNull()
    })

    it('refuses to transition from COMPLETED to FAILED and returns false', async () => {
      await repository.create({
        _id: 'import-1',
        status: ORS_IMPORT_STATUS.COMPLETED,
        files: []
      })

      const result = await repository.updateStatus(
        'import-1',
        ORS_IMPORT_STATUS.FAILED
      )

      expect(result).toBe(false)
      await laggingStores.settled()
      const after = await repository.findById('import-1')
      expect(after.status).toBe(ORS_IMPORT_STATUS.COMPLETED)
    })

    it('refuses to transition from FAILED to COMPLETED and returns false', async () => {
      await repository.create({
        _id: 'import-1',
        status: ORS_IMPORT_STATUS.FAILED,
        files: []
      })

      const result = await repository.updateStatus(
        'import-1',
        ORS_IMPORT_STATUS.COMPLETED
      )

      expect(result).toBe(false)
      await laggingStores.settled()
      const after = await repository.findById('import-1')
      expect(after.status).toBe(ORS_IMPORT_STATUS.FAILED)
    })

    it('refuses to transition away from COMPLETED even back to PROCESSING', async () => {
      await repository.create({
        _id: 'import-1',
        status: ORS_IMPORT_STATUS.COMPLETED,
        files: []
      })

      await repository.updateStatus('import-1', ORS_IMPORT_STATUS.PROCESSING)
      await laggingStores.settled()

      const after = await repository.findById('import-1')
      expect(after.status).toBe(ORS_IMPORT_STATUS.COMPLETED)
    })
  })

  describe('recordFileResult', () => {
    it('sets the result on the specified file by index', async () => {
      await repository.create({
        _id: 'import-1',
        status: ORS_IMPORT_STATUS.PROCESSING,
        files: [
          { fileId: 'f1', fileName: 'a.xlsx', s3Uri: 's3://bucket/f1' },
          { fileId: 'f2', fileName: 'b.xlsx', s3Uri: 's3://bucket/f2' }
        ]
      })

      const result = {
        status: 'success',
        sitesCreated: 3,
        mappingsUpdated: 3,
        registrationNumber: 'EPR/AB1234CD/R1',
        errors: []
      }

      await repository.recordFileResult('import-1', 1, result)
      await laggingStores.settled()

      const doc = await repository.findById('import-1')
      expect(doc.files[0].result).toBeUndefined()
      expect(doc.files[1].result).toEqual(result)
    })

    it('does nothing when recording result for nonexistent import', async () => {
      await repository.recordFileResult('nonexistent', 0, { status: 'success' })
      await laggingStores.settled()

      const found = await repository.findById('nonexistent')
      expect(found).toBeNull()
    })
  })

  describe('addFiles', () => {
    it('appends files to the import files array', async () => {
      await repository.create({
        _id: 'import-1',
        status: ORS_IMPORT_STATUS.PREPROCESSING,
        files: []
      })

      const files = [
        { fileId: 'f1', fileName: 'sites.xlsx', s3Uri: 's3://bucket/f1' },
        { fileId: 'f2', fileName: 'more.xlsx', s3Uri: 's3://bucket/f2' }
      ]

      await repository.addFiles('import-1', files)
      await laggingStores.settled()

      const doc = await repository.findById('import-1')
      expect(doc.files).toHaveLength(2)
      expect(doc.files[0]).toEqual(files[0])
      expect(doc.files[1]).toEqual(files[1])
    })

    it('appends to existing files without replacing them', async () => {
      await repository.create({
        _id: 'import-1',
        status: ORS_IMPORT_STATUS.PREPROCESSING,
        files: [{ fileId: 'f1', fileName: 'a.xlsx', s3Uri: 's3://bucket/f1' }]
      })

      await repository.addFiles('import-1', [
        { fileId: 'f2', fileName: 'b.xlsx', s3Uri: 's3://bucket/f2' }
      ])
      await laggingStores.settled()

      const doc = await repository.findById('import-1')
      expect(doc.files).toHaveLength(2)
      expect(doc.files[1].fileId).toBe('f2')
    })

    it('does nothing when import does not exist', async () => {
      await repository.addFiles('nonexistent', [
        { fileId: 'f1', fileName: 'a.xlsx', s3Uri: 's3://bucket/f1' }
      ])
      await laggingStores.settled()

      const found = await repository.findById('nonexistent')
      expect(found).toBeNull()
    })
  })

  describe('reads lag writes', () => {
    const preprocessing = () => ({
      _id: 'import-1',
      status: ORS_IMPORT_STATUS.PREPROCESSING,
      files: []
    })

    it('does not find a created import straight away', async () => {
      await repository.create(preprocessing())

      expect(await repository.findById('import-1')).toBeNull()
    })

    it('serves the previous status straight after an update', async () => {
      await seedImport(repository, laggingStores, preprocessing())

      await repository.updateStatus('import-1', ORS_IMPORT_STATUS.PROCESSING)

      const found = await repository.findById('import-1')
      expect(found.status).toBe(ORS_IMPORT_STATUS.PREPROCESSING)
    })

    it('serves the previous files straight after adding some', async () => {
      await seedImport(repository, laggingStores, preprocessing())

      await repository.addFiles('import-1', [
        { fileId: 'f1', fileName: 'a.xlsx', s3Uri: 's3://bucket/f1' }
      ])

      const found = await repository.findById('import-1')
      expect(found.files).toEqual([])
    })

    it('updates an import the lagging reads cannot see yet', async () => {
      await repository.create(preprocessing())

      expect(
        await repository.updateStatus('import-1', ORS_IMPORT_STATUS.PROCESSING)
      ).toBe(true)
    })

    it('refuses to move an import on from a terminal status the lagging reads cannot see yet', async () => {
      await seedImport(repository, laggingStores, preprocessing())
      await repository.updateStatus('import-1', ORS_IMPORT_STATUS.COMPLETED)

      expect(
        await repository.updateStatus('import-1', ORS_IMPORT_STATUS.FAILED)
      ).toBe(false)
    })
  })

  describe('createInMemoryOrsImportsRepositoryPlugin', () => {
    it('provides the repository on the server', async () => {
      const server = Hapi.server()
      await server.register(createInMemoryOrsImportsRepositoryPlugin())

      await server.initialize()

      expect(
        /** @type {ServerApp} */ (server.app).orsImportsRepository.findById
      ).toBeTypeOf('function')
    })
  })
})
