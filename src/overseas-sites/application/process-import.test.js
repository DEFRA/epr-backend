import { describe, it, expect, vi, beforeEach } from 'vitest'
import Boom from '@hapi/boom'

import { processOrsImport } from './process-import.js'
import { toRegistrationNumber } from '#domain/organisations/numbers.js'
import {
  ORS_FILE_RESULT_STATUS,
  ORS_IMPORT_STATUS
} from '../domain/import-status.js'

const REGISTRATION_NUMBER = toRegistrationNumber('EPR/AB1234CD/R1')

vi.mock('./process-import-file.js')

const { processImportFile } = await import('./process-import-file.js')

describe('processOrsImport', () => {
  let orsImportsRepository
  let uploadsRepository
  let overseasSitesRepository
  let organisationAdministrationRepository
  let systemLogsRepository
  let user
  let logger
  let orsImportMetrics

  beforeEach(() => {
    vi.clearAllMocks()

    orsImportsRepository = {
      updateStatus: vi.fn().mockResolvedValue(true),
      recordFileResult: vi.fn()
    }

    uploadsRepository = {
      findByLocation: vi.fn(),
      deleteByLocation: vi.fn()
    }

    overseasSitesRepository = {}
    organisationAdministrationRepository = {}
    systemLogsRepository = { insert: vi.fn() }
    user = {
      id: 'user-123',
      email: 'maintainer@defra.gov.uk',
      scope: ['serviceMaintainer']
    }

    logger = {
      info: vi.fn(),
      error: vi.fn(),
      warn: vi.fn()
    }

    orsImportMetrics = {
      recordStatusTransition: vi.fn(),
      recordSitesCreated: vi.fn(),
      recordFileResult: vi.fn(),
      timedImport: vi.fn((fn) => fn())
    }
  })

  const deps = () => ({
    orsImportsRepository,
    uploadsRepository,
    overseasSitesRepository,
    organisationAdministrationRepository,
    systemLogsRepository,
    logger,
    orsImportMetrics,
    user
  })

  it('processes all files in the import batch', async () => {
    const files = [
      { fileId: 'f1', fileName: 'sites1.xlsx', s3Uri: 's3://bucket/f1' },
      { fileId: 'f2', fileName: 'sites2.xlsx', s3Uri: 's3://bucket/f2' }
    ]

    uploadsRepository.findByLocation
      .mockResolvedValueOnce(Buffer.from('file1'))
      .mockResolvedValueOnce(Buffer.from('file2'))

    const successResult = {
      status: ORS_FILE_RESULT_STATUS.SUCCESS,
      sitesCreated: 3,
      mappingsUpdated: 3,
      registrationNumber: REGISTRATION_NUMBER,
      errors: []
    }
    vi.mocked(processImportFile).mockResolvedValue(successResult)

    await processOrsImport('import-123', files, deps())

    expect(orsImportsRepository.updateStatus).toHaveBeenCalledWith(
      'import-123',
      ORS_IMPORT_STATUS.PROCESSING
    )

    expect(uploadsRepository.findByLocation).toHaveBeenCalledWith(
      's3://bucket/f1'
    )
    expect(uploadsRepository.findByLocation).toHaveBeenCalledWith(
      's3://bucket/f2'
    )

    expect(processImportFile).toHaveBeenCalledTimes(2)

    expect(orsImportsRepository.recordFileResult).toHaveBeenCalledWith(
      'import-123',
      'f1',
      successResult
    )
    expect(orsImportsRepository.recordFileResult).toHaveBeenCalledWith(
      'import-123',
      'f2',
      successResult
    )

    expect(orsImportsRepository.updateStatus).toHaveBeenCalledWith(
      'import-123',
      ORS_IMPORT_STATUS.COMPLETED
    )
  })

  it('shares the sites it has imported across every file of the import', async () => {
    const files = [
      { fileId: 'f1', fileName: 'sites1.xlsx', s3Uri: 's3://bucket/f1' },
      { fileId: 'f2', fileName: 'sites2.xlsx', s3Uri: 's3://bucket/f2' }
    ]
    uploadsRepository.findByLocation.mockResolvedValue(Buffer.from('file'))
    vi.mocked(processImportFile).mockResolvedValue({
      status: ORS_FILE_RESULT_STATUS.SUCCESS,
      sitesCreated: 1,
      mappingsUpdated: 1,
      registrationNumber: REGISTRATION_NUMBER,
      errors: []
    })

    await processOrsImport('import-123', files, deps())

    const [first, second] = vi
      .mocked(processImportFile)
      .mock.calls.map(([, , importedSiteIds]) => importedSiteIds)
    expect(first).toBeInstanceOf(Map)
    expect(second).toBe(first)
  })

  it('records status transition metrics throughout processing', async () => {
    const files = [
      { fileId: 'f1', fileName: 'sites1.xlsx', s3Uri: 's3://bucket/f1' }
    ]
    uploadsRepository.findByLocation.mockResolvedValue(Buffer.from('file1'))

    const successResult = {
      status: ORS_FILE_RESULT_STATUS.SUCCESS,
      sitesCreated: 3,
      mappingsUpdated: 3,
      registrationNumber: REGISTRATION_NUMBER,
      errors: []
    }
    vi.mocked(processImportFile).mockResolvedValue(successResult)

    await processOrsImport('import-123', files, deps())

    expect(orsImportMetrics.recordStatusTransition).toHaveBeenCalledWith({
      status: ORS_IMPORT_STATUS.PROCESSING
    })
    expect(orsImportMetrics.recordStatusTransition).toHaveBeenCalledWith({
      status: ORS_IMPORT_STATUS.COMPLETED
    })
  })

  it('records file result and sites created metrics per file', async () => {
    const files = [
      { fileId: 'f1', fileName: 'sites1.xlsx', s3Uri: 's3://bucket/f1' },
      { fileId: 'f2', fileName: 'sites2.xlsx', s3Uri: 's3://bucket/f2' }
    ]

    uploadsRepository.findByLocation
      .mockResolvedValueOnce(Buffer.from('file1'))
      .mockResolvedValueOnce(Buffer.from('file2'))

    vi.mocked(processImportFile)
      .mockResolvedValueOnce({
        status: ORS_FILE_RESULT_STATUS.SUCCESS,
        sitesCreated: 5,
        mappingsUpdated: 5,
        registrationNumber: REGISTRATION_NUMBER,
        errors: []
      })
      .mockResolvedValueOnce({
        status: ORS_FILE_RESULT_STATUS.FAILURE,
        sitesCreated: 0,
        mappingsUpdated: 0,
        registrationNumber: null,
        errors: [{ field: 'file', message: 'bad data' }]
      })

    await processOrsImport('import-123', files, deps())

    expect(orsImportMetrics.recordFileResult).toHaveBeenCalledWith({
      status: ORS_FILE_RESULT_STATUS.SUCCESS
    })
    expect(orsImportMetrics.recordFileResult).toHaveBeenCalledWith({
      status: ORS_FILE_RESULT_STATUS.FAILURE
    })
    expect(orsImportMetrics.recordSitesCreated).toHaveBeenCalledWith(5)
    expect(orsImportMetrics.recordSitesCreated).toHaveBeenCalledWith(0)
  })

  it('wraps processing in timedImport for duration metrics', async () => {
    const files = [
      { fileId: 'f1', fileName: 'sites1.xlsx', s3Uri: 's3://bucket/f1' }
    ]
    uploadsRepository.findByLocation.mockResolvedValue(Buffer.from('file1'))
    vi.mocked(processImportFile).mockResolvedValue({
      status: ORS_FILE_RESULT_STATUS.SUCCESS,
      sitesCreated: 1,
      mappingsUpdated: 1,
      registrationNumber: REGISTRATION_NUMBER,
      errors: []
    })

    await processOrsImport('import-123', files, deps())

    expect(orsImportMetrics.timedImport).toHaveBeenCalledWith(
      expect.any(Function)
    )
  })

  it('records file result metrics even when file cannot be retrieved', async () => {
    const files = [
      { fileId: 'f1', fileName: 'missing.xlsx', s3Uri: 's3://bucket/f1' }
    ]
    uploadsRepository.findByLocation.mockResolvedValue(null)

    await processOrsImport('import-123', files, deps())

    expect(orsImportMetrics.recordFileResult).toHaveBeenCalledWith({
      status: ORS_FILE_RESULT_STATUS.FAILURE
    })
    expect(orsImportMetrics.recordSitesCreated).toHaveBeenCalledWith(0)
  })

  it('deletes files from S3 after successful processing', async () => {
    const files = [
      { fileId: 'f1', fileName: 'sites1.xlsx', s3Uri: 's3://bucket/f1' },
      { fileId: 'f2', fileName: 'sites2.xlsx', s3Uri: 's3://bucket/f2' }
    ]
    uploadsRepository.findByLocation.mockResolvedValue(Buffer.from('data'))
    vi.mocked(processImportFile).mockResolvedValue({
      status: ORS_FILE_RESULT_STATUS.SUCCESS,
      sitesCreated: 1,
      mappingsUpdated: 1,
      registrationNumber: REGISTRATION_NUMBER,
      errors: []
    })

    await processOrsImport('import-123', files, deps())

    expect(uploadsRepository.deleteByLocation).toHaveBeenCalledWith(
      's3://bucket/f1'
    )
    expect(uploadsRepository.deleteByLocation).toHaveBeenCalledWith(
      's3://bucket/f2'
    )
  })

  it('does not delete file from S3 when file could not be retrieved', async () => {
    const files = [
      { fileId: 'f1', fileName: 'missing.xlsx', s3Uri: 's3://bucket/f1' }
    ]
    uploadsRepository.findByLocation.mockResolvedValue(null)

    await processOrsImport('import-123', files, deps())

    expect(uploadsRepository.deleteByLocation).not.toHaveBeenCalled()
  })

  it('still records result when S3 deletion fails', async () => {
    const files = [
      { fileId: 'f1', fileName: 'sites.xlsx', s3Uri: 's3://bucket/f1' }
    ]
    uploadsRepository.findByLocation.mockResolvedValue(Buffer.from('data'))
    uploadsRepository.deleteByLocation.mockRejectedValue(
      new Error('S3 access denied')
    )
    vi.mocked(processImportFile).mockResolvedValue({
      status: ORS_FILE_RESULT_STATUS.SUCCESS,
      sitesCreated: 1,
      mappingsUpdated: 1,
      registrationNumber: REGISTRATION_NUMBER,
      errors: []
    })

    await processOrsImport('import-123', files, deps())

    expect(orsImportsRepository.recordFileResult).toHaveBeenCalledWith(
      'import-123',
      'f1',
      expect.objectContaining({ status: ORS_FILE_RESULT_STATUS.SUCCESS })
    )
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining(
          'Failed to delete file sites.xlsx from S3'
        )
      })
    )
  })

  it('isolates file failures — one failure does not block others', async () => {
    const files = [
      { fileId: 'f1', fileName: 'bad.xlsx', s3Uri: 's3://bucket/f1' },
      { fileId: 'f2', fileName: 'good.xlsx', s3Uri: 's3://bucket/f2' }
    ]

    uploadsRepository.findByLocation
      .mockResolvedValueOnce(Buffer.from('bad'))
      .mockResolvedValueOnce(Buffer.from('good'))

    const failResult = {
      status: ORS_FILE_RESULT_STATUS.FAILURE,
      sitesCreated: 0,
      mappingsUpdated: 0,
      registrationNumber: null,
      errors: [{ field: 'file', message: 'Corrupt file' }]
    }
    const successResult = {
      status: ORS_FILE_RESULT_STATUS.SUCCESS,
      sitesCreated: 2,
      mappingsUpdated: 2,
      registrationNumber: REGISTRATION_NUMBER,
      errors: []
    }
    vi.mocked(processImportFile)
      .mockResolvedValueOnce(failResult)
      .mockResolvedValueOnce(successResult)

    await processOrsImport('import-123', files, deps())

    // Both files processed despite first failure
    expect(processImportFile).toHaveBeenCalledTimes(2)
    expect(orsImportsRepository.recordFileResult).toHaveBeenCalledWith(
      'import-123',
      'f1',
      failResult
    )
    expect(orsImportsRepository.recordFileResult).toHaveBeenCalledWith(
      'import-123',
      'f2',
      successResult
    )

    expect(orsImportsRepository.updateStatus).toHaveBeenCalledWith(
      'import-123',
      ORS_IMPORT_STATUS.COMPLETED
    )
  })

  it('records failure when file cannot be fetched from S3', async () => {
    const files = [
      { fileId: 'f1', fileName: 'missing.xlsx', s3Uri: 's3://bucket/f1' }
    ]
    uploadsRepository.findByLocation.mockResolvedValue(null)

    await processOrsImport('import-123', files, deps())

    expect(orsImportsRepository.recordFileResult).toHaveBeenCalledWith(
      'import-123',
      'f1',
      {
        status: ORS_FILE_RESULT_STATUS.FAILURE,
        sitesCreated: 0,
        mappingsUpdated: 0,
        registrationNumber: null,
        errors: [
          {
            field: 'file',
            message: 'File missing.xlsx could not be retrieved from storage'
          }
        ]
      }
    )

    expect(orsImportsRepository.updateStatus).toHaveBeenCalledWith(
      'import-123',
      ORS_IMPORT_STATUS.FAILED
    )

    expect(orsImportMetrics.recordStatusTransition).toHaveBeenCalledWith({
      status: ORS_IMPORT_STATUS.FAILED
    })
    expect(orsImportMetrics.recordFileResult).toHaveBeenCalledWith({
      status: ORS_FILE_RESULT_STATUS.FAILURE
    })
    expect(orsImportMetrics.recordSitesCreated).toHaveBeenCalledWith(0)
  })

  it('catches unexpected errors from file processing and records them', async () => {
    const files = [
      { fileId: 'f1', fileName: 'crash.xlsx', s3Uri: 's3://bucket/f1' }
    ]
    uploadsRepository.findByLocation.mockResolvedValue(Buffer.from('data'))

    vi.mocked(processImportFile).mockRejectedValue(
      new Error('Unexpected DB error')
    )

    await processOrsImport('import-123', files, deps())

    expect(orsImportsRepository.recordFileResult).toHaveBeenCalledWith(
      'import-123',
      'f1',
      {
        status: ORS_FILE_RESULT_STATUS.FAILURE,
        sitesCreated: 0,
        mappingsUpdated: 0,
        registrationNumber: null,
        errors: [{ field: 'file', message: 'Unexpected DB error' }]
      }
    )

    expect(logger.error).toHaveBeenCalled()
    expect(logger.warn).not.toHaveBeenCalled()

    expect(orsImportsRepository.updateStatus).toHaveBeenCalledWith(
      'import-123',
      ORS_IMPORT_STATUS.FAILED
    )

    expect(orsImportMetrics.recordStatusTransition).toHaveBeenCalledWith({
      status: ORS_IMPORT_STATUS.FAILED
    })
    expect(orsImportMetrics.recordFileResult).toHaveBeenCalledWith({
      status: ORS_FILE_RESULT_STATUS.FAILURE
    })
    expect(orsImportMetrics.recordSitesCreated).toHaveBeenCalledWith(0)
  })

  it('logs Boom 422 data validation errors as warnings, not errors', async () => {
    const files = [
      { fileId: 'f1', fileName: 'bad-date.xlsx', s3Uri: 's3://bucket/f1' }
    ]
    uploadsRepository.findByLocation.mockResolvedValue(Buffer.from('data'))

    vi.mocked(processImportFile).mockRejectedValue(
      Boom.badData(
        'Invalid overseas site data: "validFrom" must be a valid date'
      )
    )

    await processOrsImport('import-123', files, deps())

    expect(orsImportsRepository.recordFileResult).toHaveBeenCalledWith(
      'import-123',
      'f1',
      {
        status: ORS_FILE_RESULT_STATUS.FAILURE,
        sitesCreated: 0,
        mappingsUpdated: 0,
        registrationNumber: null,
        errors: [
          {
            field: 'file',
            message:
              'Invalid overseas site data: "validFrom" must be a valid date'
          }
        ]
      }
    )

    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining('bad-date.xlsx')
      })
    )
    expect(logger.error).not.toHaveBeenCalled()

    expect(orsImportsRepository.updateStatus).toHaveBeenCalledWith(
      'import-123',
      ORS_IMPORT_STATUS.FAILED
    )
  })

  it('passes systemLogsRepository and user from deps to processImportFile', async () => {
    const files = [
      { fileId: 'f1', fileName: 'sites.xlsx', s3Uri: 's3://bucket/f1' }
    ]
    uploadsRepository.findByLocation.mockResolvedValue(Buffer.from('data'))
    vi.mocked(processImportFile).mockResolvedValue({
      status: ORS_FILE_RESULT_STATUS.SUCCESS,
      sitesCreated: 1,
      mappingsUpdated: 1,
      registrationNumber: REGISTRATION_NUMBER,
      errors: []
    })

    await processOrsImport('import-123', files, deps())

    expect(processImportFile).toHaveBeenCalledWith(
      Buffer.from('data'),
      {
        overseasSitesRepository,
        organisationAdministrationRepository,
        systemLogsRepository,
        logger,
        user
      },
      expect.any(Map)
    )
  })

  it('does not record final status metric when terminal update was blocked by another worker', async () => {
    const files = [
      { fileId: 'f1', fileName: 'sites.xlsx', s3Uri: 's3://bucket/f1' }
    ]
    uploadsRepository.findByLocation.mockResolvedValue(Buffer.from('data'))
    vi.mocked(processImportFile).mockResolvedValue({
      status: ORS_FILE_RESULT_STATUS.SUCCESS,
      sitesCreated: 1,
      mappingsUpdated: 1,
      registrationNumber: REGISTRATION_NUMBER,
      errors: []
    })
    orsImportsRepository.updateStatus
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false)

    await processOrsImport('import-123', files, deps())

    expect(orsImportMetrics.recordStatusTransition).toHaveBeenCalledWith({
      status: ORS_IMPORT_STATUS.PROCESSING
    })
    expect(orsImportMetrics.recordStatusTransition).not.toHaveBeenCalledWith({
      status: ORS_IMPORT_STATUS.COMPLETED
    })
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining('import-123')
      })
    )
  })

  it('bails out without processing when the import is missing or already finished', async () => {
    orsImportsRepository.updateStatus.mockResolvedValue(false)

    await processOrsImport(
      'import-123',
      [{ fileId: 'f1', fileName: 'sites.xlsx', s3Uri: 's3://bucket/f1' }],
      deps()
    )

    expect(orsImportsRepository.updateStatus).toHaveBeenCalledExactlyOnceWith(
      'import-123',
      ORS_IMPORT_STATUS.PROCESSING
    )
    expect(uploadsRepository.findByLocation).not.toHaveBeenCalled()
    expect(processImportFile).not.toHaveBeenCalled()
    expect(orsImportsRepository.recordFileResult).not.toHaveBeenCalled()
    expect(orsImportMetrics.timedImport).not.toHaveBeenCalled()
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({
        message:
          'ORS import import-123 is missing or already finished; skipping the command'
      })
    )
  })

  it('sets FAILED when all files in a multi-file batch fail', async () => {
    const files = [
      { fileId: 'f1', fileName: 'bad1.xlsx', s3Uri: 's3://bucket/f1' },
      { fileId: 'f2', fileName: 'bad2.xlsx', s3Uri: 's3://bucket/f2' }
    ]

    uploadsRepository.findByLocation
      .mockResolvedValueOnce(Buffer.from('bad1'))
      .mockResolvedValueOnce(Buffer.from('bad2'))

    const failResult = {
      status: ORS_FILE_RESULT_STATUS.FAILURE,
      sitesCreated: 0,
      mappingsUpdated: 0,
      registrationNumber: null,
      errors: [{ field: 'file', message: 'Invalid format' }]
    }
    vi.mocked(processImportFile).mockResolvedValue(failResult)

    await processOrsImport('import-123', files, deps())

    expect(processImportFile).toHaveBeenCalledTimes(2)
    expect(orsImportsRepository.updateStatus).toHaveBeenCalledWith(
      'import-123',
      ORS_IMPORT_STATUS.FAILED
    )

    expect(orsImportMetrics.recordStatusTransition).toHaveBeenCalledWith({
      status: ORS_IMPORT_STATUS.FAILED
    })
    expect(orsImportMetrics.recordFileResult).toHaveBeenCalledTimes(2)
    expect(orsImportMetrics.recordFileResult).toHaveBeenCalledWith({
      status: ORS_FILE_RESULT_STATUS.FAILURE
    })
  })
})
