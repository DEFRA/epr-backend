import Joi from 'joi'
import { StatusCodes } from 'http-status-codes'
import { describe, it, expect, beforeEach, afterEach } from 'vitest'

import { createInMemoryUploadsRepository } from '#adapters/repositories/uploads/inmemory.js'
import {
  settled,
  timePassesBetweenRequests
} from '#common/helpers/lagging-store.js'
import { ORS_IMPORT_STATUS } from '#overseas-sites/domain/import-status.js'
import { createInMemoryOrsImportsRepository } from '#overseas-sites/imports/repository/inmemory.js'
import { importOverseasSitesHandler } from '#overseas-sites/imports/worker/ors-import-commands.js'
import { createInMemoryOverseasSitesRepository } from '#overseas-sites/test-support.js'
import { createInMemoryOrganisationsRepository } from '#repositories/organisations/inmemory.js'
import { createInMemorySystemLogsRepository } from '#system-logs/test-support.js'
import { createTestServer } from '#test/create-test-server.js'
import { createMockLogger } from '#test/mock-logger.js'
import { signedCallback } from '#test/upload-callback.js'
import { setupAuthContext } from '#vite/helpers/setup-auth-mocking.js'

/** @import { OrsImportsRepository } from '#overseas-sites/imports/repository/port.js' */
/** @import { OrsImportsCommandExecutor } from '#overseas-sites/imports/worker/port.js' */
/** @import { TestServer } from '#test/create-test-server.js' */

const importId = 'import-every-file'
const orsBucket = 're-ex-overseas-sites'

/** @param {string} fileId */
const completedUpload = (fileId) => ({
  fileId,
  filename: `${fileId}.xlsx`,
  fileStatus: 'complete',
  s3Bucket: orsBucket,
  s3Key: `/overseas-sites/imports/${importId}/upload-1/${fileId}`
})

describe('An ORS upload completing', () => {
  setupAuthContext()

  /** @type {TestServer} */
  let server
  /** @type {OrsImportsRepository} */
  let orsImportsRepository

  /**
   * Runs the import command in the request that sends it, as the queue
   * consumer would, with no wait for the in-memory secondaries to catch up.
   */
  const importCommandRunInline = () => {
    const logger = createMockLogger()
    const deps = {
      logger,
      orsImportsRepository,
      uploadsRepository: createInMemoryUploadsRepository(),
      overseasSitesRepository: createInMemoryOverseasSitesRepository()(),
      organisationAdministrationRepository:
        createInMemoryOrganisationsRepository()(),
      systemLogsRepository: createInMemorySystemLogsRepository()(logger)
    }

    /** @type {OrsImportsCommandExecutor} */
    return {
      importOverseasSites: async (id, files, user) =>
        importOverseasSitesHandler.execute(
          Joi.attempt(
            { importId: id, files, user },
            importOverseasSitesHandler.payloadSchema
          ),
          deps
        )
    }
  }

  const seedImportAwaitingUpload = async () => {
    await orsImportsRepository.create({
      _id: importId,
      status: ORS_IMPORT_STATUS.PREPROCESSING,
      files: []
    })
    await settled()
  }

  beforeEach(async () => {
    orsImportsRepository = createInMemoryOrsImportsRepository()()

    server = await createTestServer({
      repositories: {
        orsImportsRepository: () => orsImportsRepository
      },
      workers: {
        orsImportsWorker: importCommandRunInline()
      }
    })
  })

  afterEach(async () => {
    await server.stop()
  })

  it('imports every file the upload added, before the secondary has caught up with them', async () => {
    await seedImportAwaitingUpload()

    const response = await server.inject({
      method: 'POST',
      url: signedCallback(
        `/v1/overseas-sites/imports/${importId}/upload-completed`
      ),
      payload: {
        form: {
          orsUpload: [completedUpload('file-1'), completedUpload('file-2')]
        }
      }
    })
    expect(response.statusCode).toBe(StatusCodes.ACCEPTED)

    await timePassesBetweenRequests()
    const imported = await orsImportsRepository.findById(importId)

    expect(
      imported?.files.map(({ fileId, result }) => ({ fileId, result }))
    ).toEqual([
      {
        fileId: 'file-1',
        result: expect.objectContaining({ status: expect.any(String) })
      },
      {
        fileId: 'file-2',
        result: expect.objectContaining({ status: expect.any(String) })
      }
    ])
  })
})
