import { ORS_IMPORT_STATUS } from '../../domain/import-status.js'
import { createInMemoryOrsImportsRepository } from '../repository/inmemory.js'
import {
  importOverseasSitesHandler,
  orsImportCommandHandlers
} from './ors-import-commands.js'
import { timePassesBetweenRequests } from '#common/helpers/lagging-store.js'

vi.mock('../../application/process-import.js')
vi.mock('../../metrics/ors-imports.js')

const { processOrsImport } = await import('../../application/process-import.js')
const { orsImportMetrics } = await import('../../metrics/ors-imports.js')

const files = [
  { fileId: 'file-1', fileName: 'sites.xlsx', s3Uri: 's3://bucket/file-1' }
]

const seedImport = (orsImportsRepository, _id, status) =>
  orsImportsRepository.create({ _id, status, files: [] })

describe('orsImportCommandHandlers', () => {
  let deps
  let orsImportsRepository

  beforeEach(() => {
    orsImportsRepository = createInMemoryOrsImportsRepository()()
    deps = {
      logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
      orsImportsRepository,
      uploadsRepository: {},
      overseasSitesRepository: {},
      organisationAdministrationRepository: {}
    }
  })

  afterEach(() => {
    vi.resetAllMocks()
  })

  it('exports one handler', () => {
    expect(orsImportCommandHandlers).toHaveLength(1)
  })

  describe('import-overseas-sites handler', () => {
    const handler = importOverseasSitesHandler

    it('has command "import-overseas-sites"', () => {
      expect(handler.command).toBe('import-overseas-sites')
    })

    describe('payloadSchema', () => {
      it('accepts a valid payload', () => {
        const { error } = handler.payloadSchema.validate({
          importId: 'import-123',
          files
        })

        expect(error).toBeUndefined()
      })

      it('requires importId', () => {
        const { error } = handler.payloadSchema.validate({ files })

        expect(error?.message).toBe('"importId" is required')
      })

      it('requires the files to import', () => {
        const { error } = handler.payloadSchema.validate({
          importId: 'import-123'
        })

        expect(error?.message).toBe('"files" is required')
      })

      it('refuses a command with no files to import', () => {
        const { error } = handler.payloadSchema.validate({
          importId: 'import-123',
          files: []
        })

        expect(error?.message).toBe('"files" must contain at least 1 items')
      })

      it('rejects unknown fields', () => {
        const { error } = handler.payloadSchema.validate({
          importId: 'import-123',
          files,
          extra: true
        })

        expect(error?.message).toContain('"extra" is not allowed')
      })

      it('accepts a user carrying a resolved role', () => {
        const { error } = handler.payloadSchema.validate({
          importId: 'import-123',
          files,
          user: {
            id: 'user-1',
            email: 'maintainer@example.com',
            scope: ['admin.read'],
            role: 'service_maintainer'
          }
        })

        expect(error).toBeUndefined()
      })

      it('accepts a user with a null role', () => {
        const { error } = handler.payloadSchema.validate({
          importId: 'import-123',
          files,
          user: {
            id: 'user-1',
            email: 'operator@example.com',
            scope: ['operator'],
            role: null
          }
        })

        expect(error).toBeUndefined()
      })

      it('rejects a user without a role', () => {
        const { error } = handler.payloadSchema.validate({
          importId: 'import-123',
          files,
          user: {
            id: 'user-1',
            email: 'operator@example.com',
            scope: ['operator']
          }
        })

        expect(error?.message).toBe('"user.role" is required')
      })
    })

    describe('execute', () => {
      it('passes the payload files and user through to processOrsImport', async () => {
        const user = {
          id: 'user-1',
          email: 'maintainer@example.com',
          scope: ['serviceMaintainer'],
          role: 'service_maintainer'
        }

        await handler.execute({ importId: 'import-123', files, user }, deps)

        expect(processOrsImport).toHaveBeenCalledWith('import-123', files, {
          orsImportsRepository: deps.orsImportsRepository,
          uploadsRepository: deps.uploadsRepository,
          overseasSitesRepository: deps.overseasSitesRepository,
          organisationAdministrationRepository:
            deps.organisationAdministrationRepository,
          logger: deps.logger,
          orsImportMetrics,
          user
        })
      })

      it('defaults to the system user when the payload carries none', async () => {
        await handler.execute({ importId: 'import-123', files }, deps)

        expect(processOrsImport).toHaveBeenCalledWith('import-123', files, {
          orsImportsRepository: deps.orsImportsRepository,
          uploadsRepository: deps.uploadsRepository,
          overseasSitesRepository: deps.overseasSitesRepository,
          organisationAdministrationRepository:
            deps.organisationAdministrationRepository,
          logger: deps.logger,
          orsImportMetrics,
          user: { id: 'system', email: 'system', scope: [], role: null }
        })
      })
    })

    describe('onFailure', () => {
      it('marks a non-terminal import as failed and records the transition', async () => {
        await seedImport(
          orsImportsRepository,
          'import-123',
          ORS_IMPORT_STATUS.PROCESSING
        )

        await handler.onFailure({ importId: 'import-123' }, deps)

        await timePassesBetweenRequests()
        const stored = await orsImportsRepository.findById('import-123')
        expect(stored.status).toBe(ORS_IMPORT_STATUS.FAILED)
        expect(orsImportMetrics.recordStatusTransition).toHaveBeenCalledWith({
          status: ORS_IMPORT_STATUS.FAILED
        })
      })

      it('leaves a terminal import untouched, recording no metric and logging the skip', async () => {
        await seedImport(
          orsImportsRepository,
          'import-123',
          ORS_IMPORT_STATUS.COMPLETED
        )

        await handler.onFailure({ importId: 'import-123' }, deps)

        await timePassesBetweenRequests()
        const stored = await orsImportsRepository.findById('import-123')
        expect(stored.status).toBe(ORS_IMPORT_STATUS.COMPLETED)
        expect(orsImportMetrics.recordStatusTransition).not.toHaveBeenCalled()
        expect(deps.logger.info).toHaveBeenCalledWith(
          expect.objectContaining({
            message: expect.stringContaining('import-123')
          })
        )
      })

      it('logs an error when the repository throws', async () => {
        const updateError = new Error('Database error')
        orsImportsRepository.updateStatus = vi
          .fn()
          .mockRejectedValue(updateError)

        await handler.onFailure({ importId: 'import-123' }, deps)

        expect(deps.logger.error).toHaveBeenCalledWith(
          expect.objectContaining({
            err: updateError,
            message: 'Failed to mark ORS import import-123 as failed'
          })
        )
      })
    })

    describe('logging context', () => {
      it('returns importId context', () => {
        expect(handler.describe({ importId: 'import-123' })).toBe(
          'importId=import-123'
        )
      })
    })
  })
})
