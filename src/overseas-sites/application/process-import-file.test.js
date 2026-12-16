import { describe, it, expect, vi, beforeEach } from 'vitest'

import { processImportFile } from './process-import-file.js'
import { ORS_FILE_RESULT_STATUS } from '#overseas-sites/domain/import-status.js'
import { SpreadsheetValidationError } from '#common/helpers/spreadsheet/spreadsheet-validation-error.js'
import { createLaggingStores } from '#common/helpers/lagging-store.js'
import { createInMemoryOverseasSitesRepository } from '#overseas-sites/test-support.js'

vi.mock('../parsers/ors-spreadsheet-parser.js')

const { parse } = await import('../parsers/ors-spreadsheet-parser.js')

describe('processImportFile', () => {
  let overseasSitesRepository
  let organisationAdministrationRepository
  let systemLogsRepository
  let logger
  let user

  beforeEach(() => {
    vi.clearAllMocks()

    overseasSitesRepository = {
      create: vi.fn(),
      findByProperties: vi.fn()
    }

    organisationAdministrationRepository = {
      findByOrganisationNumber: vi.fn(),
      replaceRegistrationOverseasSites: vi.fn()
    }

    systemLogsRepository = {
      insert: vi.fn()
    }

    logger = {
      info: vi.fn(),
      error: vi.fn(),
      warn: vi.fn()
    }

    user = {
      id: 'user-123',
      email: 'maintainer@defra.gov.uk',
      scope: ['serviceMaintainer']
    }
  })

  const deps = () => ({
    overseasSitesRepository,
    organisationAdministrationRepository,
    systemLogsRepository,
    logger,
    user
  })

  it('creates overseas site records and replaces registration mapping', async () => {
    const buffer = Buffer.from('fake-spreadsheet')

    vi.mocked(parse).mockResolvedValue({
      metadata: {
        organisationNumber: '500001',
        registrationNumber: 'EPR/AB1234CD/R1',
        packagingWasteCategory: 'Plastic',
        accreditationNumber: 'ACC-001'
      },
      sites: [
        {
          orsId: '001',
          country: 'Germany',
          name: 'Test Site A',
          address: {
            line1: '123 Berlin St',
            line2: null,
            townOrCity: 'Berlin',
            stateOrRegion: null,
            postcode: '10115'
          },
          coordinates: null,
          validFrom: null,
          rowNumber: 10
        },
        {
          orsId: '002',
          country: 'France',
          name: 'Test Site B',
          address: {
            line1: '456 Paris Ave',
            line2: 'Suite 2',
            townOrCity: 'Paris',
            stateOrRegion: 'Ile-de-France',
            postcode: '75001'
          },
          coordinates: '48.8566,2.3522',
          validFrom: '2025-01-01',
          rowNumber: 11
        }
      ],
      errors: []
    })

    const org = {
      id: 'org-mongo-id-123',
      organisationNumber: '500001',
      version: 5,
      registrations: [
        {
          id: 'reg-id-abc',
          registrationNumber: 'EPR/AB1234CD/R1',
          wasteProcessingType: 'exporter',
          overseasSites: {}
        }
      ]
    }
    organisationAdministrationRepository.findByOrganisationNumber.mockResolvedValue(
      org
    )

    overseasSitesRepository.create
      .mockResolvedValueOnce({ id: 'site-id-aaa' })
      .mockResolvedValueOnce({ id: 'site-id-bbb' })

    organisationAdministrationRepository.replaceRegistrationOverseasSites.mockResolvedValue(
      true
    )

    const result = await processImportFile(buffer, deps(), new Map())

    expect(result).toEqual({
      status: ORS_FILE_RESULT_STATUS.SUCCESS,
      sitesCreated: 2,
      mappingsUpdated: 2,
      registrationNumber: 'EPR/AB1234CD/R1',
      errors: []
    })

    expect(
      organisationAdministrationRepository.findByOrganisationNumber
    ).toHaveBeenCalledWith('500001')
    expect(overseasSitesRepository.create).toHaveBeenCalledTimes(2)

    // First site
    const firstCall = overseasSitesRepository.create.mock.calls[0][0]
    expect(firstCall.name).toBe('Test Site A')
    expect(firstCall.country).toBe('Germany')
    expect(firstCall.address.line1).toBe('123 Berlin St')

    // Second site
    const secondCall = overseasSitesRepository.create.mock.calls[1][0]
    expect(secondCall.name).toBe('Test Site B')
    expect(secondCall.country).toBe('France')

    expect(
      organisationAdministrationRepository.replaceRegistrationOverseasSites
    ).toHaveBeenCalledWith('org-mongo-id-123', 5, 'reg-id-abc', {
      '001': { overseasSiteId: 'site-id-aaa' },
      '002': { overseasSiteId: 'site-id-bbb' }
    })
  })

  it('returns failure when spreadsheet has parse errors', async () => {
    const buffer = Buffer.from('bad-spreadsheet')

    vi.mocked(parse).mockResolvedValue({
      metadata: {
        organisationNumber: '500001',
        registrationNumber: 'EPR/AB1234CD/R1',
        packagingWasteCategory: 'Plastic',
        accreditationNumber: null
      },
      sites: [],
      errors: [
        { rowNumber: 10, field: 'name', message: '"name" is required' },
        {
          rowNumber: 11,
          field: 'address.line1',
          message: '"address.line1" is required'
        }
      ]
    })

    const result = await processImportFile(buffer, deps(), new Map())

    expect(result.status).toBe(ORS_FILE_RESULT_STATUS.FAILURE)
    expect(result.sitesCreated).toBe(0)
    expect(result.mappingsUpdated).toBe(0)
    expect(result.errors).toHaveLength(2)
    expect(result.registrationNumber).toBe('EPR/AB1234CD/R1')

    expect(
      organisationAdministrationRepository.findByOrganisationNumber
    ).not.toHaveBeenCalled()
    expect(overseasSitesRepository.create).not.toHaveBeenCalled()
  })

  it('rethrows non-SpreadsheetValidationError exceptions', async () => {
    const buffer = Buffer.from('corrupt')

    vi.mocked(parse).mockRejectedValue(new Error('ExcelJS internal error'))

    await expect(processImportFile(buffer, deps(), new Map())).rejects.toThrow(
      'ExcelJS internal error'
    )
  })

  it('returns failure and logs a warning when spreadsheet structure is invalid', async () => {
    const buffer = Buffer.from('no-worksheet')

    const validationError = new SpreadsheetValidationError(
      "Missing required 'ORS ID Log' worksheet"
    )
    vi.mocked(parse).mockRejectedValue(validationError)

    const result = await processImportFile(buffer, deps(), new Map())

    expect(result.status).toBe(ORS_FILE_RESULT_STATUS.FAILURE)
    expect(result.sitesCreated).toBe(0)
    expect(result.errors).toEqual([
      {
        field: 'file',
        message: "Missing required 'ORS ID Log' worksheet"
      }
    ])

    expect(logger.warn).toHaveBeenCalledWith({
      err: validationError,
      message:
        "Invalid ORS spreadsheet structure: Missing required 'ORS ID Log' worksheet"
    })
    expect(logger.error).not.toHaveBeenCalled()
  })

  it('returns failure when organisation is not found', async () => {
    const buffer = Buffer.from('spreadsheet')

    vi.mocked(parse).mockResolvedValue({
      metadata: {
        organisationNumber: '999999',
        registrationNumber: 'EPR/XX0000XX/R1',
        packagingWasteCategory: null,
        accreditationNumber: null
      },
      sites: [
        {
          orsId: '001',
          country: 'Germany',
          name: 'Test Site',
          address: {
            line1: '1 Test St',
            line2: null,
            townOrCity: 'Berlin',
            stateOrRegion: null,
            postcode: null
          },
          coordinates: null,
          validFrom: null,
          rowNumber: 10
        }
      ],
      errors: []
    })

    organisationAdministrationRepository.findByOrganisationNumber.mockResolvedValue(
      null
    )

    const result = await processImportFile(buffer, deps(), new Map())

    expect(result.status).toBe(ORS_FILE_RESULT_STATUS.FAILURE)
    expect(result.errors).toEqual([
      {
        field: 'orgId',
        message: 'Organisation with orgId 999999 not found'
      }
    ])
    expect(overseasSitesRepository.create).not.toHaveBeenCalled()
  })

  it('returns failure when registration is not found in organisation', async () => {
    const buffer = Buffer.from('spreadsheet')

    vi.mocked(parse).mockResolvedValue({
      metadata: {
        organisationNumber: '500001',
        registrationNumber: 'EPR/NOMATCH/R1',
        packagingWasteCategory: null,
        accreditationNumber: null
      },
      sites: [
        {
          orsId: '001',
          country: 'Germany',
          name: 'Test Site',
          address: {
            line1: '1 Test St',
            line2: null,
            townOrCity: 'Berlin',
            stateOrRegion: null,
            postcode: null
          },
          coordinates: null,
          validFrom: null,
          rowNumber: 10
        }
      ],
      errors: []
    })

    organisationAdministrationRepository.findByOrganisationNumber.mockResolvedValue(
      {
        id: 'org-mongo-id-123',
        organisationNumber: '500001',
        version: 3,
        registrations: [
          {
            id: 'reg-id-abc',
            registrationNumber: 'EPR/AB1234CD/R1',
            wasteProcessingType: 'exporter'
          }
        ]
      }
    )

    const result = await processImportFile(buffer, deps(), new Map())

    expect(result.status).toBe(ORS_FILE_RESULT_STATUS.FAILURE)
    expect(result.errors).toEqual([
      {
        field: 'registrationNumber',
        message: 'Registration EPR/NOMATCH/R1 not found in organisation 500001'
      }
    ])
    expect(overseasSitesRepository.create).not.toHaveBeenCalled()
  })

  it('parses validFrom dates when creating site records', async () => {
    const buffer = Buffer.from('spreadsheet')

    vi.mocked(parse).mockResolvedValue({
      metadata: {
        organisationNumber: '500001',
        registrationNumber: 'EPR/AB1234CD/R1',
        packagingWasteCategory: null,
        accreditationNumber: null
      },
      sites: [
        {
          orsId: '001',
          country: 'Germany',
          name: 'Test Site',
          address: {
            line1: '1 Test St',
            line2: null,
            townOrCity: 'Berlin',
            stateOrRegion: null,
            postcode: null
          },
          coordinates: null,
          validFrom: '2025-06-15',
          rowNumber: 10
        }
      ],
      errors: []
    })

    organisationAdministrationRepository.findByOrganisationNumber.mockResolvedValue(
      {
        id: 'org-id',
        organisationNumber: '500001',
        version: 1,
        registrations: [
          {
            id: 'reg-id',
            registrationNumber: 'EPR/AB1234CD/R1',
            wasteProcessingType: 'exporter'
          }
        ]
      }
    )

    overseasSitesRepository.create.mockResolvedValue({ id: 'site-id' })
    organisationAdministrationRepository.replaceRegistrationOverseasSites.mockResolvedValue(
      true
    )

    await processImportFile(buffer, deps(), new Map())

    const createArg = overseasSitesRepository.create.mock.calls[0][0]
    expect(createArg.validFrom).toBeInstanceOf(Date)
    expect(createArg.validFrom.toISOString()).toContain('2025-06-15')
  })

  it('returns failure when replaceRegistrationOverseasSites has version conflict', async () => {
    const buffer = Buffer.from('spreadsheet')

    vi.mocked(parse).mockResolvedValue({
      metadata: {
        organisationNumber: '500001',
        registrationNumber: 'EPR/AB1234CD/R1',
        packagingWasteCategory: null,
        accreditationNumber: null
      },
      sites: [
        {
          orsId: '001',
          country: 'Germany',
          name: 'Test Site',
          address: {
            line1: '1 Test St',
            line2: null,
            townOrCity: 'Berlin',
            stateOrRegion: null,
            postcode: null
          },
          coordinates: null,
          validFrom: null,
          rowNumber: 10
        }
      ],
      errors: []
    })

    organisationAdministrationRepository.findByOrganisationNumber.mockResolvedValue(
      {
        id: 'org-id',
        organisationNumber: '500001',
        version: 1,
        registrations: [
          {
            id: 'reg-id',
            registrationNumber: 'EPR/AB1234CD/R1',
            wasteProcessingType: 'exporter'
          }
        ]
      }
    )

    overseasSitesRepository.create.mockResolvedValue({ id: 'site-id' })
    organisationAdministrationRepository.replaceRegistrationOverseasSites.mockResolvedValue(
      false
    )

    const result = await processImportFile(buffer, deps(), new Map())

    expect(result.status).toBe(ORS_FILE_RESULT_STATUS.FAILURE)
    expect(result.errors[0].message).toContain('version conflict')
  })

  it('reuses existing site when all properties match instead of creating a new one', async () => {
    const buffer = Buffer.from('spreadsheet')

    vi.mocked(parse).mockResolvedValue({
      metadata: {
        organisationNumber: '500001',
        registrationNumber: 'EPR/AB1234CD/R1',
        packagingWasteCategory: null,
        accreditationNumber: null
      },
      sites: [
        {
          orsId: '001',
          country: 'Germany',
          name: 'Existing Site',
          address: {
            line1: '1 Berlin St',
            line2: null,
            townOrCity: 'Berlin',
            stateOrRegion: null,
            postcode: '10115'
          },
          coordinates: null,
          validFrom: null,
          rowNumber: 10
        },
        {
          orsId: '002',
          country: 'France',
          name: 'New Site',
          address: {
            line1: '2 Paris Ave',
            line2: null,
            townOrCity: 'Paris',
            stateOrRegion: null,
            postcode: null
          },
          coordinates: null,
          validFrom: null,
          rowNumber: 11
        }
      ],
      errors: []
    })

    organisationAdministrationRepository.findByOrganisationNumber.mockResolvedValue(
      {
        id: 'org-id',
        organisationNumber: '500001',
        version: 1,
        registrations: [
          {
            id: 'reg-id',
            registrationNumber: 'EPR/AB1234CD/R1',
            wasteProcessingType: 'exporter'
          }
        ]
      }
    )

    overseasSitesRepository.findByProperties
      .mockResolvedValueOnce({ id: 'existing-site-id' })
      .mockResolvedValueOnce(null)

    overseasSitesRepository.create.mockResolvedValue({ id: 'new-site-id' })
    organisationAdministrationRepository.replaceRegistrationOverseasSites.mockResolvedValue(
      true
    )

    const result = await processImportFile(buffer, deps(), new Map())

    expect(result.status).toBe(ORS_FILE_RESULT_STATUS.SUCCESS)
    expect(result.sitesCreated).toBe(1)
    expect(result.mappingsUpdated).toBe(2)

    expect(overseasSitesRepository.findByProperties).toHaveBeenCalledTimes(2)
    expect(overseasSitesRepository.create).toHaveBeenCalledTimes(1)

    expect(
      organisationAdministrationRepository.replaceRegistrationOverseasSites
    ).toHaveBeenCalledWith('org-id', 1, 'reg-id', {
      '001': { overseasSiteId: 'existing-site-id' },
      '002': { overseasSiteId: 'new-site-id' }
    })
  })

  it('creates a system log entry on successful import', async () => {
    const buffer = Buffer.from('spreadsheet')

    vi.mocked(parse).mockResolvedValue({
      metadata: {
        organisationNumber: '500001',
        registrationNumber: 'EPR/AB1234CD/R1',
        packagingWasteCategory: null,
        accreditationNumber: null
      },
      sites: [
        {
          orsId: '001',
          country: 'Germany',
          name: 'Test Site',
          address: {
            line1: '1 Test St',
            line2: null,
            townOrCity: 'Berlin',
            stateOrRegion: null,
            postcode: null
          },
          coordinates: null,
          validFrom: null,
          rowNumber: 10
        }
      ],
      errors: []
    })

    organisationAdministrationRepository.findByOrganisationNumber.mockResolvedValue(
      {
        id: 'org-id',
        organisationNumber: '500001',
        version: 1,
        registrations: [
          {
            id: 'reg-id',
            registrationNumber: 'EPR/AB1234CD/R1',
            wasteProcessingType: 'exporter'
          }
        ]
      }
    )

    overseasSitesRepository.create.mockResolvedValue({ id: 'site-id' })
    organisationAdministrationRepository.replaceRegistrationOverseasSites.mockResolvedValue(
      true
    )

    await processImportFile(buffer, deps(), new Map())

    expect(systemLogsRepository.insert).toHaveBeenCalledWith({
      createdAt: expect.any(Date),
      createdBy: user,
      event: {
        category: 'entity',
        subCategory: 'overseas-sites',
        action: 'import-completed'
      },
      context: {
        organisationId: 'org-id',
        organisationNumber: '500001',
        registrationId: 'reg-id',
        registrationNumber: 'EPR/AB1234CD/R1',
        sitesCreated: 1,
        mappingsUpdated: 1
      }
    })
  })

  it('does not create a system log entry when import fails', async () => {
    const buffer = Buffer.from('spreadsheet')

    vi.mocked(parse).mockResolvedValue({
      metadata: {
        organisationNumber: '999999',
        registrationNumber: 'EPR/XX0000XX/R1',
        packagingWasteCategory: null,
        accreditationNumber: null
      },
      sites: [
        {
          orsId: '001',
          country: 'Germany',
          name: 'Test Site',
          address: {
            line1: '1 Test St',
            line2: null,
            townOrCity: 'Berlin',
            stateOrRegion: null,
            postcode: null
          },
          coordinates: null,
          validFrom: null,
          rowNumber: 10
        }
      ],
      errors: []
    })

    organisationAdministrationRepository.findByOrganisationNumber.mockResolvedValue(
      null
    )

    await processImportFile(buffer, deps(), new Map())

    expect(systemLogsRepository.insert).not.toHaveBeenCalled()
  })

  it('does not create a system log entry on version conflict', async () => {
    const buffer = Buffer.from('spreadsheet')

    vi.mocked(parse).mockResolvedValue({
      metadata: {
        organisationNumber: '500001',
        registrationNumber: 'EPR/AB1234CD/R1',
        packagingWasteCategory: null,
        accreditationNumber: null
      },
      sites: [
        {
          orsId: '001',
          country: 'Germany',
          name: 'Test Site',
          address: {
            line1: '1 Test St',
            line2: null,
            townOrCity: 'Berlin',
            stateOrRegion: null,
            postcode: null
          },
          coordinates: null,
          validFrom: null,
          rowNumber: 10
        }
      ],
      errors: []
    })

    organisationAdministrationRepository.findByOrganisationNumber.mockResolvedValue(
      {
        id: 'org-id',
        organisationNumber: '500001',
        version: 1,
        registrations: [
          {
            id: 'reg-id',
            registrationNumber: 'EPR/AB1234CD/R1',
            wasteProcessingType: 'exporter'
          }
        ]
      }
    )

    overseasSitesRepository.create.mockResolvedValue({ id: 'site-id' })
    organisationAdministrationRepository.replaceRegistrationOverseasSites.mockResolvedValue(
      false
    )

    await processImportFile(buffer, deps(), new Map())

    expect(systemLogsRepository.insert).not.toHaveBeenCalled()
  })

  it('still returns success when system log write fails', async () => {
    const buffer = Buffer.from('spreadsheet')

    vi.mocked(parse).mockResolvedValue({
      metadata: {
        organisationNumber: '500001',
        registrationNumber: 'EPR/AB1234CD/R1',
        packagingWasteCategory: null,
        accreditationNumber: null
      },
      sites: [
        {
          orsId: '001',
          country: 'Germany',
          name: 'Test Site',
          address: {
            line1: '1 Test St',
            line2: null,
            townOrCity: 'Berlin',
            stateOrRegion: null,
            postcode: null
          },
          coordinates: null,
          validFrom: null,
          rowNumber: 10
        }
      ],
      errors: []
    })

    organisationAdministrationRepository.findByOrganisationNumber.mockResolvedValue(
      {
        id: 'org-id',
        organisationNumber: '500001',
        version: 1,
        registrations: [
          {
            id: 'reg-id',
            registrationNumber: 'EPR/AB1234CD/R1',
            wasteProcessingType: 'exporter'
          }
        ]
      }
    )

    overseasSitesRepository.create.mockResolvedValue({ id: 'site-id' })
    organisationAdministrationRepository.replaceRegistrationOverseasSites.mockResolvedValue(
      true
    )
    systemLogsRepository.insert.mockRejectedValue(
      new Error('MongoDB connection lost')
    )

    const result = await processImportFile(buffer, deps(), new Map())

    expect(result.status).toBe(ORS_FILE_RESULT_STATUS.SUCCESS)
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining(
          'Failed to write system log for ORS import'
        )
      })
    )
  })

  it('sets null validFrom when not provided', async () => {
    const buffer = Buffer.from('spreadsheet')

    vi.mocked(parse).mockResolvedValue({
      metadata: {
        organisationNumber: '500001',
        registrationNumber: 'EPR/AB1234CD/R1',
        packagingWasteCategory: null,
        accreditationNumber: null
      },
      sites: [
        {
          orsId: '001',
          country: 'Germany',
          name: 'Test Site',
          address: {
            line1: '1 Test St',
            line2: null,
            townOrCity: 'Berlin',
            stateOrRegion: null,
            postcode: null
          },
          coordinates: null,
          validFrom: null,
          rowNumber: 10
        }
      ],
      errors: []
    })

    organisationAdministrationRepository.findByOrganisationNumber.mockResolvedValue(
      {
        id: 'org-id',
        organisationNumber: '500001',
        version: 1,
        registrations: [
          {
            id: 'reg-id',
            registrationNumber: 'EPR/AB1234CD/R1',
            wasteProcessingType: 'exporter'
          }
        ]
      }
    )

    overseasSitesRepository.create.mockResolvedValue({ id: 'site-id' })
    organisationAdministrationRepository.replaceRegistrationOverseasSites.mockResolvedValue(
      true
    )

    await processImportFile(buffer, deps(), new Map())

    const createArg = overseasSitesRepository.create.mock.calls[0][0]
    expect(createArg.validFrom).toBeNull()
  })

  describe('while the overseas sites repository lags its writes', () => {
    let laggingStores

    const METADATA = {
      organisationNumber: '500001',
      registrationNumber: 'EPR/AB1234CD/R1',
      packagingWasteCategory: 'Plastic',
      accreditationNumber: null
    }

    /**
     * @param {string} orsId
     * @param {number} rowNumber
     */
    const berlinSite = (orsId, rowNumber) => ({
      orsId,
      country: 'Germany',
      name: 'Test Site A',
      address: {
        line1: '123 Berlin St',
        line2: null,
        townOrCity: 'Berlin',
        stateOrRegion: null,
        postcode: '10115'
      },
      coordinates: null,
      validFrom: '2025-01-01',
      rowNumber
    })

    beforeEach(() => {
      laggingStores = createLaggingStores()
      overseasSitesRepository = createInMemoryOverseasSitesRepository(
        [],
        laggingStores
      )()
      organisationAdministrationRepository.findByOrganisationNumber.mockResolvedValue(
        {
          id: 'org-mongo-id-123',
          organisationNumber: '500001',
          version: 5,
          registrations: [
            {
              id: 'reg-id-abc',
              registrationNumber: 'EPR/AB1234CD/R1',
              wasteProcessingType: 'exporter',
              overseasSites: {}
            }
          ]
        }
      )
      organisationAdministrationRepository.replaceRegistrationOverseasSites.mockResolvedValue(
        true
      )
    })

    it('creates one site for two rows that describe it', async () => {
      vi.mocked(parse).mockResolvedValue({
        metadata: METADATA,
        sites: [berlinSite('001', 10), berlinSite('002', 11)],
        errors: []
      })

      const result = await processImportFile(
        Buffer.from('fake-spreadsheet'),
        deps(),
        new Map()
      )
      await laggingStores.settled()

      const sites = await overseasSitesRepository.findAll()
      expect(sites).toHaveLength(1)
      expect(result.sitesCreated).toBe(1)
      expect(
        organisationAdministrationRepository.replaceRegistrationOverseasSites
      ).toHaveBeenCalledWith('org-mongo-id-123', 5, 'reg-id-abc', {
        '001': { overseasSiteId: sites[0].id },
        '002': { overseasSiteId: sites[0].id }
      })
    })

    it('creates one site for a site that two files of one import list', async () => {
      vi.mocked(parse).mockResolvedValue({
        metadata: METADATA,
        sites: [berlinSite('001', 10)],
        errors: []
      })
      const importedSiteIds = new Map()

      await processImportFile(
        Buffer.from('first-spreadsheet'),
        deps(),
        importedSiteIds
      )
      const second = await processImportFile(
        Buffer.from('second-spreadsheet'),
        deps(),
        importedSiteIds
      )
      await laggingStores.settled()

      expect(await overseasSitesRepository.findAll()).toHaveLength(1)
      expect(second.sitesCreated).toBe(0)
    })
  })
})
