import { randomUUID } from 'crypto'

import { createInMemorySummaryLogExtractor } from '#application/summary-logs/extractor-inmemory.js'
import { createSummaryLogsValidator } from '#application/summary-logs/validate.js'
import { VALIDATION_SEVERITY } from '#common/enums/validation.js'
import { logger } from '#common/helpers/logging/logger.js'
import {
  ORGANISATION_STATUS,
  WASTE_PROCESSING_TYPE
} from '#domain/organisations/model.js'
import { SUMMARY_LOG_STATUS } from '#domain/summary-logs/status.js'
import { PROCESSING_TYPES } from '#domain/summary-logs/meta-fields.js'
import { tableSchemasOf } from '#domain/summary-logs/table-schemas/index.js'
import { DEFAULT_TEMPLATE_YEAR } from '#domain/summary-logs/template-year.js'
import { createOrganisationBuilders } from '#repositories/organisations/contract/test-data.js'
import {
  approvedStatusFrom,
  createInMemoryOrganisationReadRepository
} from '#organisation-read-model/test-support.js'
import { summaryLogFactory } from '#summary-logs/repository/contract/test-data.js'
import { createInMemorySummaryLogsRepository } from '#summary-logs/repository/inmemory.js'
import { createInMemoryLedgerRepository } from '#waste-balances/test-support.js'
import { createInMemorySummaryLogRowStatesRepository } from '#waste-records/test-support.js'
import { createReportsService } from '#reports/application/report-service.js'
import { createInMemoryReportsRepository } from '#reports/test-support.js'
import { toSummaryLogId } from '#domain/summary-logs/ids.js'

const { buildOrganisation } = createOrganisationBuilders()

/** @import {DataSection, MetadataEntry, SummaryLogExtractor} from '#domain/summary-logs/extractor/port.js' */
/** @import {WasteProcessingTypeValue} from '#domain/organisations/model.js' */

describe('SummaryLogsValidator integration', () => {
  let summaryLogsRepository

  beforeEach(async () => {
    summaryLogsRepository = createInMemorySummaryLogsRepository()(logger)
  })

  const buildAccreditation = (
    wasteProcessingType,
    accreditationNumber,
    reprocessingType = 'input'
  ) => {
    const accreditationId = randomUUID()
    return {
      id: accreditationId,
      accreditationNumber,
      material: 'paper',
      wasteProcessingType,
      ...(wasteProcessingType === 'reprocessor' && { reprocessingType }),
      formSubmission: { id: accreditationId, time: new Date() },
      submittedToRegulator: 'ea'
    }
  }

  const createTestOrg = (
    wasteProcessingType,
    registrationNumber,
    accreditationNumber,
    reprocessingType = 'input',
    unlinkedAccreditations = []
  ) => {
    const registrationId = randomUUID()

    const accreditation = accreditationNumber
      ? buildAccreditation(
          wasteProcessingType,
          accreditationNumber,
          reprocessingType
        )
      : undefined

    const registration = {
      id: registrationId,
      registrationNumber,
      material: 'paper',
      wasteProcessingType,
      ...(wasteProcessingType === 'reprocessor' && { reprocessingType }),
      formSubmission: { id: registrationId, time: new Date() },
      submittedToRegulator: 'ea',
      ...(accreditation && { accreditationId: accreditation.id })
    }

    return {
      ...buildOrganisation({
        registrations: [registration],
        accreditations: [
          ...(accreditation ? [accreditation] : []),
          ...unlinkedAccreditations
        ]
      }),
      status: ORGANISATION_STATUS.ACTIVE
    }
  }

  const createExtractor = (fileId, metadata, data = {}) => {
    return createInMemorySummaryLogExtractor({
      [fileId]: {
        meta: metadata,
        data
      }
    })
  }

  /**
   * A read model serving the summary log's registration as the test
   * organisation holds it, and the summary log's accreditation for its year,
   * approved from the year's start, when the organisation holds that
   * accreditation.
   *
   * @param {Record<string, any>} summaryLog
   * @param {Record<string, any>} testOrg
   */
  const readModelServing = (
    { organisationNumber, registrationNumber, accreditationNumber, year },
    testOrg
  ) => {
    const [{ wasteProcessingType, reprocessingType, material }] =
      testOrg.registrations
    const held = testOrg.accreditations.some(
      (/** @type {any} */ candidate) =>
        candidate.accreditationNumber === accreditationNumber
    )
    const approved = approvedStatusFrom(`${year}-01-01`)
    return createInMemoryOrganisationReadRepository([
      /** @type {any} */ ({
        organisationNumber,
        registrations: {
          [registrationNumber]: {
            status: approved,
            standingByDate: {},
            wasteProcessingType,
            ...(reprocessingType && { reprocessingType }),
            ...(wasteProcessingType === 'exporter' && { overseasSites: {} }),
            material,
            accreditations: held
              ? {
                  [year]: {
                    accreditationNumber,
                    status: approved,
                    ...(wasteProcessingType === 'exporter' && {
                      overseasSites: {}
                    }),
                    year
                  }
                }
              : {}
          }
        }
      })
    ])()
  }

  const createSummaryLog = (testOrg, storedAccreditation) => {
    const [{ id: registrationId, registrationNumber }] = testOrg.registrations
    return summaryLogFactory.validating({
      organisationId: testOrg.id,
      registrationId,
      accreditationId: storedAccreditation?.id ?? null,
      organisationNumber: testOrg.organisationNumber,
      ...(registrationNumber && { registrationNumber }),
      accreditationNumber: storedAccreditation?.accreditationNumber ?? null
    })
  }

  /**
   * @typedef {{
   *   registrationType?: WasteProcessingTypeValue;
   *   registrationWRN?: string;
   *   accreditationNumber?: string;
   *   reprocessingType?: 'input' | 'output';
   *   metadata?: Record<string, MetadataEntry>;
   *   data?: Record<string, DataSection>;
   *   summaryLogExtractor?: SummaryLogExtractor;
   *   testOrg?: ReturnType<typeof createTestOrg>;
   *   storedAccreditation?: { id: string, accreditationNumber: string | null } | null;
   * }} RunValidationParams
   * @param {RunValidationParams} params
   */
  const runValidation = async ({
    registrationType,
    registrationWRN,
    accreditationNumber,
    reprocessingType = 'input',
    metadata,
    data,
    summaryLogExtractor,
    testOrg = createTestOrg(
      registrationType,
      registrationWRN,
      accreditationNumber,
      reprocessingType
    ),
    storedAccreditation = accreditationNumber ? testOrg.accreditations[0] : null
  }) => {
    const summaryLog = createSummaryLog(testOrg, storedAccreditation)
    const summaryLogId = randomUUID()

    const extractor =
      summaryLogExtractor || createExtractor(summaryLog.file.id, metadata, data)

    const ledgerRepository = createInMemoryLedgerRepository()()
    const summaryLogRowStatesRepository =
      createInMemorySummaryLogRowStatesRepository()()

    const validateSummaryLog = createSummaryLogsValidator({
      logger,
      summaryLogsRepository,
      organisationReadRepository: readModelServing(summaryLog, testOrg),
      summaryLogRowStatesRepository,
      ledgerRepository,
      reportsService: createReportsService(createInMemoryReportsRepository()()),
      summaryLogExtractor: extractor
    })

    const insertedVersion = await summaryLogsRepository.insert(
      summaryLogId,
      summaryLog
    )
    const visibleBeforeValidation =
      await summaryLogsRepository.findById(summaryLogId)

    const updated = await validateSummaryLog(
      toSummaryLogId(summaryLogId),
      insertedVersion
    )

    return {
      summaryLogId,
      updated,
      visibleBeforeValidation,
      summaryLog,
      testOrg
    }
  }

  it('finds a summary log inserted before the store has caught up', async () => {
    const { updated, visibleBeforeValidation } = await runValidation({
      registrationType: 'reprocessor',
      registrationWRN: 'REG-123',
      summaryLogExtractor: {
        extract: async () => {
          throw new Error('extraction error')
        }
      }
    })

    expect(visibleBeforeValidation).toBeNull()
    expect(updated.summaryLog.status).toBe(SUMMARY_LOG_STATUS.INVALID)
  })

  it('returns the summary log as a read at its version finds it', async () => {
    const { summaryLogId, updated } = await runValidation({
      registrationType: 'reprocessor',
      registrationWRN: 'REG-123',
      summaryLogExtractor: {
        extract: async () => {
          throw new Error('extraction error')
        }
      }
    })

    expect(updated).toEqual(
      await summaryLogsRepository.findById(summaryLogId, updated.version)
    )
  })

  it('should update status as expected when validation succeeds', async () => {
    const accreditationNumber = 'ACC-001'
    const metadata = {
      REGISTRATION_NUMBER: {
        value: 'REG-123',
        location: { sheet: 'Cover', row: 1, column: 'B' }
      },
      PROCESSING_TYPE: {
        value: 'REPROCESSOR_INPUT',
        location: { sheet: 'Cover', row: 2, column: 'B' }
      },
      MATERIAL: {
        value: 'Paper_and_board',
        location: { sheet: 'Cover', row: 3, column: 'B' }
      },
      TEMPLATE_VERSION: {
        value: 5,
        location: { sheet: 'Cover', row: 4, column: 'B' }
      },
      ACCREDITATION_NUMBER: {
        value: accreditationNumber,
        location: { sheet: 'Cover', row: 5, column: 'B' }
      }
    }

    const { updated } = await runValidation({
      registrationType: 'reprocessor',
      registrationWRN: 'REG-123',
      accreditationNumber,
      metadata
    })

    expect(updated.summaryLog.status).toBe(SUMMARY_LOG_STATUS.VALIDATED)
    expect(updated.summaryLog.validation?.issues).toEqual([])
  })

  it('should fail validation when extraction throws an error', async () => {
    const { updated } = await runValidation({
      registrationType: 'reprocessor',
      registrationWRN: 'REG-123',
      summaryLogExtractor: {
        extract: async () => {
          throw new Error('extraction error')
        }
      }
    })

    expect(updated.summaryLog.status).toBe(SUMMARY_LOG_STATUS.INVALID)
    expect(updated.summaryLog.validation?.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'VALIDATION_SYSTEM_ERROR' })
      ])
    )
  })

  describe('successful type matching', () => {
    describe.each([
      {
        registrationType: WASTE_PROCESSING_TYPE.REPROCESSOR,
        registrationWRN: 'REG-123',
        accreditationNumber: 'ACC-001',
        spreadsheetType: 'REPROCESSOR_INPUT'
      },
      {
        registrationType: WASTE_PROCESSING_TYPE.EXPORTER,
        registrationWRN: 'REG-456',
        accreditationNumber: 'ACC-002',
        spreadsheetType: 'EXPORTER'
      }
    ])(
      'when $spreadsheetType type matches $registrationType registration',
      ({
        registrationType,
        registrationWRN,
        accreditationNumber,
        spreadsheetType
      }) => {
        it('should validate successfully', async () => {
          const metadata = {
            REGISTRATION_NUMBER: {
              value: registrationWRN,
              location: { sheet: 'Cover', row: 1, column: 'B' }
            },
            PROCESSING_TYPE: {
              value: spreadsheetType,
              location: { sheet: 'Cover', row: 2, column: 'B' }
            },
            MATERIAL: {
              value: 'Paper_and_board',
              location: { sheet: 'Cover', row: 3, column: 'B' }
            },
            TEMPLATE_VERSION: {
              value: 5,
              location: { sheet: 'Cover', row: 4, column: 'B' }
            },
            ACCREDITATION_NUMBER: {
              value: accreditationNumber,
              location: { sheet: 'Cover', row: 5, column: 'B' }
            }
          }

          const { updated } = await runValidation({
            registrationType,
            registrationWRN,
            accreditationNumber,
            metadata
          })

          expect(updated.summaryLog.status).toBe(SUMMARY_LOG_STATUS.VALIDATED)
          expect(updated.summaryLog.validation?.issues).toEqual([])
        })
      }
    )
  })

  describe('type mismatches', () => {
    describe.each([
      {
        registrationType: WASTE_PROCESSING_TYPE.REPROCESSOR,
        registrationWRN: 'REG-123',
        spreadsheetType: 'EXPORTER'
      },
      {
        registrationType: WASTE_PROCESSING_TYPE.EXPORTER,
        registrationWRN: 'REG-456',
        spreadsheetType: 'REPROCESSOR_INPUT'
      }
    ])(
      'when $spreadsheetType type does not match $registrationType registration',
      ({ registrationType, registrationWRN, spreadsheetType }) => {
        it('should fail validation with mismatch error', async () => {
          const metadata = {
            REGISTRATION_NUMBER: {
              value: registrationWRN,
              location: { sheet: 'Cover', row: 1, column: 'B' }
            },
            PROCESSING_TYPE: {
              value: spreadsheetType,
              location: { sheet: 'Cover', row: 2, column: 'B' }
            },
            MATERIAL: {
              value: 'Paper_and_board',
              location: { sheet: 'Cover', row: 3, column: 'B' }
            },
            TEMPLATE_VERSION: {
              value: 5,
              location: { sheet: 'Cover', row: 4, column: 'B' }
            }
          }

          const { updated } = await runValidation({
            registrationType,
            registrationWRN,
            metadata
          })

          expect(updated.summaryLog.status).toBe(SUMMARY_LOG_STATUS.INVALID)
          expect(updated.summaryLog.validation?.issues).toEqual(
            expect.arrayContaining([
              expect.objectContaining({ code: 'PROCESSING_TYPE_MISMATCH' })
            ])
          )
        })
      }
    )
  })

  describe('invalid type scenarios', () => {
    it('should fail validation when type is missing', async () => {
      const metadata = {
        REGISTRATION_NUMBER: {
          value: 'REG-123',
          location: { sheet: 'Cover', row: 1, column: 'B' }
        },
        MATERIAL: {
          value: 'Paper_and_board',
          location: { sheet: 'Cover', row: 3, column: 'B' }
        },
        TEMPLATE_VERSION: {
          value: 5,
          location: { sheet: 'Cover', row: 4, column: 'B' }
        }
      }

      const { updated } = await runValidation({
        registrationType: 'reprocessor',
        registrationWRN: 'REG-123',
        metadata
      })

      expect(updated.summaryLog.status).toBe(SUMMARY_LOG_STATUS.INVALID)
      expect(updated.summaryLog.validation?.issues).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ code: 'PROCESSING_TYPE_REQUIRED' })
        ])
      )
    })

    it('should fail validation when type is unrecognized', async () => {
      const metadata = {
        REGISTRATION_NUMBER: {
          value: 'REG-123',
          location: { sheet: 'Cover', row: 1, column: 'B' }
        },
        PROCESSING_TYPE: {
          value: 'INVALID_TYPE',
          location: { sheet: 'Cover', row: 2, column: 'B' }
        },
        MATERIAL: {
          value: 'Paper_and_board',
          location: { sheet: 'Cover', row: 3, column: 'B' }
        },
        TEMPLATE_VERSION: {
          value: 5,
          location: { sheet: 'Cover', row: 4, column: 'B' }
        }
      }

      const { updated } = await runValidation({
        registrationType: 'reprocessor',
        registrationWRN: 'REG-123',
        metadata
      })

      expect(updated.summaryLog.status).toBe(SUMMARY_LOG_STATUS.INVALID)
      expect(updated.summaryLog.validation?.issues).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ code: 'PROCESSING_TYPE_INVALID' })
        ])
      )
    })

    it('should fail validation with four fatal issues, two on PROCESSING_TYPE, when every Cover cell is null', async () => {
      /** @param {number} row */
      const nullCell = (row) => ({
        value: null,
        location: { sheet: 'Cover', row, column: 'B' }
      })
      const metadata = {
        REGISTRATION_NUMBER: nullCell(1),
        PROCESSING_TYPE: nullCell(2),
        MATERIAL: nullCell(3),
        TEMPLATE_VERSION: nullCell(4),
        ACCREDITATION_NUMBER: nullCell(5)
      }

      const { updated } = await runValidation({
        registrationType: 'reprocessor',
        registrationWRN: 'REG-123',
        metadata
      })

      expect(updated.summaryLog.status).toBe(SUMMARY_LOG_STATUS.INVALID)
      expect(
        updated.summaryLog.validation?.issues?.map(
          ({ severity, code, context }) => ({
            severity,
            code,
            field: context.location.field
          })
        )
      ).toEqual([
        {
          severity: VALIDATION_SEVERITY.FATAL,
          code: 'PROCESSING_TYPE_INVALID',
          field: 'PROCESSING_TYPE'
        },
        {
          severity: VALIDATION_SEVERITY.FATAL,
          code: 'VALIDATION_FALLBACK_ERROR',
          field: 'PROCESSING_TYPE'
        },
        {
          severity: VALIDATION_SEVERITY.FATAL,
          code: 'TEMPLATE_VERSION_INVALID',
          field: 'TEMPLATE_VERSION'
        },
        {
          severity: VALIDATION_SEVERITY.FATAL,
          code: 'REGISTRATION_REQUIRED',
          field: 'REGISTRATION_NUMBER'
        }
      ])
    })
  })

  describe('accreditation number validation', () => {
    it('should validate successfully when registration has accreditation and numbers match', async () => {
      const accreditationNumber = '87654321'

      const { updated } = await runValidation({
        registrationType: 'reprocessor',
        registrationWRN: 'REG-123',
        accreditationNumber,
        metadata: {
          TEMPLATE_VERSION: {
            value: '5.0',
            location: { sheet: 'Cover', row: 1, column: 'B' }
          },
          REGISTRATION_NUMBER: {
            value: 'REG-123',
            location: { sheet: 'Cover', row: 2, column: 'B' }
          },
          PROCESSING_TYPE: {
            value: 'REPROCESSOR_INPUT',
            location: { sheet: 'Cover', row: 3, column: 'B' }
          },
          MATERIAL: {
            value: 'Paper_and_board',
            location: { sheet: 'Cover', row: 4, column: 'B' }
          },
          ACCREDITATION_NUMBER: {
            value: accreditationNumber,
            location: { sheet: 'Cover', row: 5, column: 'B' }
          }
        }
      })

      expect(updated.summaryLog.status).toBe(SUMMARY_LOG_STATUS.VALIDATED)
      expect(updated.summaryLog.validation?.issues).toEqual([])
    })

    it('should fail validation when registration has accreditation but spreadsheet number does not match', async () => {
      const { updated } = await runValidation({
        registrationType: 'reprocessor',
        registrationWRN: 'REG-123',
        accreditationNumber: '87654321',
        metadata: {
          TEMPLATE_VERSION: {
            value: '5.0',
            location: { sheet: 'Cover', row: 1, column: 'B' }
          },
          REGISTRATION_NUMBER: {
            value: 'REG-123',
            location: { sheet: 'Cover', row: 2, column: 'B' }
          },
          PROCESSING_TYPE: {
            value: 'REPROCESSOR_INPUT',
            location: { sheet: 'Cover', row: 3, column: 'B' }
          },
          MATERIAL: {
            value: 'Paper_and_board',
            location: { sheet: 'Cover', row: 4, column: 'B' }
          },
          ACCREDITATION_NUMBER: {
            value: '99999999',
            location: { sheet: 'Cover', row: 5, column: 'B' }
          }
        }
      })

      expect(updated.version).toBe(2)
      expect(updated.summaryLog.status).toBe(SUMMARY_LOG_STATUS.INVALID)
      expect(updated.summaryLog.validation?.issues).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ code: 'ACCREDITATION_MISMATCH' })
        ])
      )
    })

    it('should fail validation when registration has accreditation but spreadsheet is missing accreditation number', async () => {
      const { updated } = await runValidation({
        registrationType: 'reprocessor',
        registrationWRN: 'REG-123',
        accreditationNumber: '87654321',
        metadata: {
          TEMPLATE_VERSION: {
            value: '5.0',
            location: { sheet: 'Cover', row: 1, column: 'B' }
          },
          REGISTRATION_NUMBER: {
            value: 'REG-123',
            location: { sheet: 'Cover', row: 2, column: 'B' }
          },
          PROCESSING_TYPE: {
            value: 'REPROCESSOR_INPUT',
            location: { sheet: 'Cover', row: 3, column: 'B' }
          },
          MATERIAL: {
            value: 'Paper_and_board',
            location: { sheet: 'Cover', row: 4, column: 'B' }
          }
        }
      })

      expect(updated.version).toBe(2)
      expect(updated.summaryLog.status).toBe(SUMMARY_LOG_STATUS.INVALID)
      expect(updated.summaryLog.validation?.issues).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ code: 'ACCREDITATION_MISSING' })
        ])
      )
    })

    it('should validate successfully when registration has no accreditation and spreadsheet is blank', async () => {
      const { updated } = await runValidation({
        registrationType: 'exporter',
        registrationWRN: 'REG-456',
        metadata: {
          TEMPLATE_VERSION: {
            value: '2.1',
            location: { sheet: 'Cover', row: 1, column: 'B' }
          },
          REGISTRATION_NUMBER: {
            value: 'REG-456',
            location: { sheet: 'Cover', row: 2, column: 'B' }
          },
          PROCESSING_TYPE: {
            value: 'EXPORTER_REGISTERED_ONLY',
            location: { sheet: 'Cover', row: 3, column: 'B' }
          },
          MATERIAL: {
            value: 'Paper_and_board',
            location: { sheet: 'Cover', row: 4, column: 'B' }
          }
        }
      })

      expect(updated.summaryLog.status).toBe(SUMMARY_LOG_STATUS.VALIDATED)
      expect(updated.summaryLog.validation?.issues).toEqual([])
    })

    it('should fail validation when registered-only org uploads accredited template', async () => {
      const { updated } = await runValidation({
        registrationType: 'exporter',
        registrationWRN: 'REG-456',
        metadata: {
          TEMPLATE_VERSION: {
            value: '5.0',
            location: { sheet: 'Cover', row: 1, column: 'B' }
          },
          REGISTRATION_NUMBER: {
            value: 'REG-456',
            location: { sheet: 'Cover', row: 2, column: 'B' }
          },
          PROCESSING_TYPE: {
            value: 'EXPORTER',
            location: { sheet: 'Cover', row: 3, column: 'B' }
          },
          MATERIAL: {
            value: 'Paper_and_board',
            location: { sheet: 'Cover', row: 4, column: 'B' }
          }
        }
      })

      expect(updated.version).toBe(2)
      expect(updated.summaryLog.status).toBe(SUMMARY_LOG_STATUS.INVALID)
      expect(updated.summaryLog.validation?.issues).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ code: 'PROCESSING_TYPE_MISMATCH' })
        ])
      )
    })
  })

  describe('registered-only reprocessor', () => {
    const registeredOnlyMetadata = {
      REGISTRATION_NUMBER: {
        value: 'REG-789',
        location: { sheet: 'Cover', row: 1, column: 'B' }
      },
      PROCESSING_TYPE: {
        value: 'REPROCESSOR_REGISTERED_ONLY',
        location: { sheet: 'Cover', row: 2, column: 'B' }
      },
      MATERIAL: {
        value: 'Paper_and_board',
        location: { sheet: 'Cover', row: 3, column: 'B' }
      },
      TEMPLATE_VERSION: {
        value: 2.1,
        location: { sheet: 'Cover', row: 4, column: 'B' }
      }
    }

    it('should validate successfully', async () => {
      const { updated } = await runValidation({
        registrationType: 'reprocessor',
        registrationWRN: 'REG-789',
        metadata: registeredOnlyMetadata
      })

      expect(updated.summaryLog.status).toBe(SUMMARY_LOG_STATUS.VALIDATED)
      expect(updated.summaryLog.validation?.issues).toEqual([])
    })

    it('should validate successfully with data rows present', async () => {
      const { updated } = await runValidation({
        registrationType: 'reprocessor',
        registrationWRN: 'REG-789',
        metadata: registeredOnlyMetadata,
        data: {
          RECEIVED_LOADS_FOR_REPROCESSING: {
            location: { sheet: 'Received', row: 7, column: 'A' },
            headers: [
              'ROW_ID',
              'MONTH_RECEIVED_FOR_REPROCESSING',
              'NET_WEIGHT',
              'HOW_DID_YOU_CALCULATE_RECYCLABLE_PROPORTION',
              'RECYCLABLE_PROPORTION_PERCENTAGE',
              'TONNAGE_RECEIVED_FOR_RECYCLING',
              'SUPPLIER_NAME',
              'SUPPLIER_ADDRESS',
              'SUPPLIER_POSTCODE',
              'SUPPLIER_EMAIL',
              'SUPPLIER_PHONE_NUMBER',
              'ACTIVITIES_CARRIED_OUT_BY_SUPPLIER'
            ],
            rows: [
              {
                rowNumber: 8,
                values: [
                  1000,
                  '2025-01-01',
                  10.5,
                  'Actual weight (100%)',
                  0.95,
                  9.975,
                  'Supplier Co',
                  '1 High St',
                  'SW1A 1AA',
                  'supplier@example.com',
                  '01234567',
                  'Sorting'
                ]
              }
            ]
          },
          SENT_ON_LOADS: {
            location: { sheet: 'Sent on', row: 7, column: 'A' },
            headers: [
              'ROW_ID',
              'DATE_LOAD_LEFT_SITE',
              'TONNAGE_OF_UK_PACKAGING_WASTE_SENT_ON',
              'FINAL_DESTINATION_FACILITY_TYPE',
              'FINAL_DESTINATION_NAME',
              'FINAL_DESTINATION_ADDRESS',
              'FINAL_DESTINATION_POSTCODE'
            ],
            rows: [
              {
                rowNumber: 8,
                values: [
                  5000,
                  new Date('2025-03-01'),
                  5.0,
                  'Reprocessor',
                  'Dest Co',
                  '2 Low St',
                  'EC1A 1BB'
                ]
              }
            ]
          }
        }
      })

      expect(updated.summaryLog.status).toBe(SUMMARY_LOG_STATUS.VALIDATED)
      expect(updated.summaryLog.validation?.issues).toEqual([])
    })
  })

  describe('registered-only exporter', () => {
    const registeredOnlyMetadata = {
      REGISTRATION_NUMBER: {
        value: 'REG-EXP-789',
        location: { sheet: 'Cover', row: 1, column: 'B' }
      },
      PROCESSING_TYPE: {
        value: 'EXPORTER_REGISTERED_ONLY',
        location: { sheet: 'Cover', row: 2, column: 'B' }
      },
      MATERIAL: {
        value: 'Paper_and_board',
        location: { sheet: 'Cover', row: 3, column: 'B' }
      },
      TEMPLATE_VERSION: {
        value: 2.1,
        location: { sheet: 'Cover', row: 4, column: 'B' }
      }
    }

    it('should validate successfully', async () => {
      const { updated } = await runValidation({
        registrationType: 'exporter',
        registrationWRN: 'REG-EXP-789',
        metadata: registeredOnlyMetadata
      })

      expect(updated.summaryLog.status).toBe(SUMMARY_LOG_STATUS.VALIDATED)
      expect(updated.summaryLog.validation?.issues).toEqual([])
    })
  })

  describe('when the summary log stores its accreditation', () => {
    const exporterMetadata = (processingType, accreditationNumber) => ({
      REGISTRATION_NUMBER: {
        value: 'REG-456',
        location: { sheet: 'Cover', row: 1, column: 'B' }
      },
      PROCESSING_TYPE: {
        value: processingType,
        location: { sheet: 'Cover', row: 2, column: 'B' }
      },
      MATERIAL: {
        value: 'Paper_and_board',
        location: { sheet: 'Cover', row: 3, column: 'B' }
      },
      TEMPLATE_VERSION: {
        value: processingType === 'EXPORTER' ? 5 : 2.1,
        location: { sheet: 'Cover', row: 4, column: 'B' }
      },
      ...(accreditationNumber && {
        ACCREDITATION_NUMBER: {
          value: accreditationNumber,
          location: { sheet: 'Cover', row: 5, column: 'B' }
        }
      })
    })

    it('rejects a registered-only template when the stored accreditation is not the registration’s', async () => {
      const accreditation = buildAccreditation('exporter', '22222222')

      const { updated } = await runValidation({
        testOrg: createTestOrg('exporter', 'REG-456', undefined, 'input', [
          accreditation
        ]),
        storedAccreditation: accreditation,
        metadata: exporterMetadata('EXPORTER_REGISTERED_ONLY')
      })

      expect(updated.summaryLog.status).toBe(SUMMARY_LOG_STATUS.INVALID)
      expect(updated.summaryLog.validation?.issues).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ code: 'PROCESSING_TYPE_MISMATCH' })
        ])
      )
    })

    it('rejects an accredited template when the stored accreditation is null on an accredited registration', async () => {
      const { updated } = await runValidation({
        registrationType: 'exporter',
        registrationWRN: 'REG-456',
        accreditationNumber: '11111111',
        storedAccreditation: null,
        metadata: exporterMetadata('EXPORTER', '11111111')
      })

      expect(updated.summaryLog.status).toBe(SUMMARY_LOG_STATUS.INVALID)
      expect(updated.summaryLog.validation?.issues).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ code: 'PROCESSING_TYPE_MISMATCH' })
        ])
      )
    })

    it('accepts a registered-only template when the stored accreditation is null on an accredited registration', async () => {
      const { updated } = await runValidation({
        registrationType: 'exporter',
        registrationWRN: 'REG-456',
        accreditationNumber: '11111111',
        storedAccreditation: null,
        metadata: exporterMetadata('EXPORTER_REGISTERED_ONLY')
      })

      expect(updated.summaryLog.status).toBe(SUMMARY_LOG_STATUS.VALIDATED)
      expect(updated.summaryLog.validation?.issues).toEqual([])
    })

    it('rejects an accredited template whose number does not match the stored accreditation', async () => {
      const storedAccreditation = buildAccreditation('exporter', '22222222')

      const { updated } = await runValidation({
        testOrg: createTestOrg('exporter', 'REG-456', '11111111', 'input', [
          storedAccreditation
        ]),
        storedAccreditation,
        metadata: exporterMetadata('EXPORTER', '11111111')
      })

      expect(updated.summaryLog.status).toBe(SUMMARY_LOG_STATUS.INVALID)
      expect(updated.summaryLog.validation?.issues).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ code: 'ACCREDITATION_MISMATCH' })
        ])
      )
    })

    it('fails with a system error when the stored accreditation cannot be found', async () => {
      const { updated } = await runValidation({
        registrationType: 'exporter',
        registrationWRN: 'REG-456',
        accreditationNumber: '11111111',
        storedAccreditation: {
          id: randomUUID(),
          accreditationNumber: '99999999'
        },
        metadata: exporterMetadata('EXPORTER', '11111111')
      })

      expect(updated.summaryLog.status).toBe(SUMMARY_LOG_STATUS.INVALID)
      expect(updated.summaryLog.validation?.issues).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ code: 'VALIDATION_SYSTEM_ERROR' })
        ])
      )
    })
  })

  describe('validation issue logging', () => {
    let infoSpy

    beforeEach(() => {
      infoSpy = vi.spyOn(logger, 'info').mockImplementation(() => {})
    })

    afterEach(() => {
      infoSpy.mockRestore()
    })

    const filterByAction = (action) =>
      infoSpy.mock.calls
        .map(([payload]) => payload)
        .filter((payload) => payload?.event?.action === action)

    it('should emit an info log per issue plus a summary log when validation produces issues', async () => {
      const metadata = {
        REGISTRATION_NUMBER: {
          value: 'REG-123',
          location: { sheet: 'Cover', row: 1, column: 'B' }
        },
        MATERIAL: {
          value: 'Paper_and_board',
          location: { sheet: 'Cover', row: 3, column: 'B' }
        },
        TEMPLATE_VERSION: {
          value: 5,
          location: { sheet: 'Cover', row: 4, column: 'B' }
        }
      }

      await runValidation({
        registrationType: 'reprocessor',
        registrationWRN: 'REG-123',
        metadata
      })

      const issueLogs = filterByAction('summary_log_validation_issue')
      const summaryLogs = filterByAction('summary_log_validation_completed')

      expect(issueLogs).toHaveLength(1)
      expect(summaryLogs).toHaveLength(1)
    })

    it('should not emit validation-issue info logs when validation passes cleanly', async () => {
      const accreditationNumber = 'ACC-001'
      const metadata = {
        REGISTRATION_NUMBER: {
          value: 'REG-123',
          location: { sheet: 'Cover', row: 1, column: 'B' }
        },
        PROCESSING_TYPE: {
          value: 'REPROCESSOR_INPUT',
          location: { sheet: 'Cover', row: 2, column: 'B' }
        },
        MATERIAL: {
          value: 'Paper_and_board',
          location: { sheet: 'Cover', row: 3, column: 'B' }
        },
        TEMPLATE_VERSION: {
          value: 5,
          location: { sheet: 'Cover', row: 4, column: 'B' }
        },
        ACCREDITATION_NUMBER: {
          value: accreditationNumber,
          location: { sheet: 'Cover', row: 5, column: 'B' }
        }
      }

      await runValidation({
        registrationType: 'reprocessor',
        registrationWRN: 'REG-123',
        accreditationNumber,
        metadata
      })

      const issueLogs = filterByAction('summary_log_validation_issue')
      const summaryLogs = filterByAction('summary_log_validation_completed')

      expect(issueLogs).toStrictEqual([])
      expect(summaryLogs).toStrictEqual([])
    })

    it('should structure the per-issue log with CDP-indexed fields and no PII', async () => {
      const metadata = {
        REGISTRATION_NUMBER: {
          value: 'REG-123',
          location: { sheet: 'Cover', row: 1, column: 'B' }
        },
        MATERIAL: {
          value: 'Paper_and_board',
          location: { sheet: 'Cover', row: 3, column: 'B' }
        },
        TEMPLATE_VERSION: {
          value: 5,
          location: { sheet: 'Cover', row: 4, column: 'B' }
        }
      }

      const { summaryLogId } = await runValidation({
        registrationType: 'reprocessor',
        registrationWRN: 'REG-123',
        metadata
      })

      const [issueLog] = filterByAction('summary_log_validation_issue')

      expect(issueLog).toStrictEqual({
        message: expect.stringContaining(
          'Summary log validation issue: PROCESSING_TYPE_REQUIRED'
        ),
        event: {
          kind: 'event',
          category: 'server',
          action: 'summary_log_validation_issue',
          outcome: 'failure',
          type: 'error',
          reference: summaryLogId,
          reason: 'PROCESSING_TYPE_REQUIRED'
        },
        error: {
          code: 'PROCESSING_TYPE_REQUIRED',
          type: 'fatal',
          message: expect.stringContaining(
            "Invalid meta field 'PROCESSING_TYPE'"
          ),
          id: 'field=PROCESSING_TYPE'
        }
      })
    })

    it('should encode location as a semicolon-delimited composite in error.id', async () => {
      const metadata = {
        REGISTRATION_NUMBER: {
          value: 'REG-123',
          location: { sheet: 'Cover', row: 1, column: 'B' }
        },
        PROCESSING_TYPE: {
          value: 'REPROCESSOR_INPUT',
          location: { sheet: 'Cover', row: 2, column: 'B' }
        },
        MATERIAL: {
          value: 'Paper_and_board',
          location: { sheet: 'Cover', row: 3, column: 'B' }
        },
        TEMPLATE_VERSION: {
          value: 5,
          location: { sheet: 'Cover', row: 4, column: 'B' }
        },
        ACCREDITATION_NUMBER: {
          value: '99999999',
          location: { sheet: 'Cover', row: 5, column: 'B' }
        }
      }

      await runValidation({
        registrationType: 'reprocessor',
        registrationWRN: 'REG-123',
        accreditationNumber: '87654321',
        metadata
      })

      const [issueLog] = filterByAction('summary_log_validation_issue')

      expect(issueLog.error.id).toBe(
        'sheet=Cover;row=5;column=B;field=ACCREDITATION_NUMBER'
      )
    })

    it('should omit error.id when the issue has no location context', async () => {
      const errorMessage = 'Test extraction error'
      const { summaryLogId } = await runValidation({
        registrationType: 'reprocessor',
        registrationWRN: 'REG-123',
        summaryLogExtractor: {
          extract: async () => {
            throw new Error(errorMessage)
          }
        }
      })

      const [issueLog] = filterByAction('summary_log_validation_issue')

      expect(issueLog).toStrictEqual({
        message: 'Summary log validation issue: VALIDATION_SYSTEM_ERROR',
        event: {
          kind: 'event',
          category: 'server',
          action: 'summary_log_validation_issue',
          outcome: 'failure',
          type: 'error',
          reference: summaryLogId,
          reason: 'VALIDATION_SYSTEM_ERROR'
        },
        error: {
          code: 'VALIDATION_SYSTEM_ERROR',
          type: 'fatal',
          message: errorMessage
        }
      })
    })

    it('should structure the summary log with counts and org/reg in message', async () => {
      const metadata = {
        REGISTRATION_NUMBER: {
          value: 'REG-123',
          location: { sheet: 'Cover', row: 1, column: 'B' }
        },
        MATERIAL: {
          value: 'Paper_and_board',
          location: { sheet: 'Cover', row: 3, column: 'B' }
        },
        TEMPLATE_VERSION: {
          value: 5,
          location: { sheet: 'Cover', row: 4, column: 'B' }
        }
      }

      const { summaryLogId, summaryLog } = await runValidation({
        registrationType: 'reprocessor',
        registrationWRN: 'REG-123',
        metadata
      })

      const [summaryLogPayload] = filterByAction(
        'summary_log_validation_completed'
      )

      expect(summaryLogPayload).toStrictEqual({
        message: `Summary log validation completed: fatal=1 error=0 warning=0 total=1 logged=1 organisationNumber=${summaryLog.organisationNumber} registrationNumber=${summaryLog.registrationNumber}`,
        event: {
          kind: 'event',
          category: 'server',
          action: 'summary_log_validation_completed',
          outcome: 'failure',
          reference: summaryLogId
        }
      })
    })

    it('should never include the actual value, organisationId or registrationId in per-issue logs', async () => {
      const piiValue = 'sensitive-operator-data-value'
      const metadata = {
        REGISTRATION_NUMBER: {
          value: 'REG-123',
          location: { sheet: 'Cover', row: 1, column: 'B' }
        },
        PROCESSING_TYPE: {
          value: piiValue,
          location: { sheet: 'Cover', row: 2, column: 'B' }
        },
        MATERIAL: {
          value: 'Paper_and_board',
          location: { sheet: 'Cover', row: 3, column: 'B' }
        },
        TEMPLATE_VERSION: {
          value: 5,
          location: { sheet: 'Cover', row: 4, column: 'B' }
        }
      }

      const { testOrg } = await runValidation({
        registrationType: 'reprocessor',
        registrationWRN: 'REG-123',
        metadata
      })

      const issueLogs = filterByAction('summary_log_validation_issue')
      const serialised = JSON.stringify(issueLogs)

      expect(serialised).not.toContain(piiValue)
      expect(serialised).not.toContain(testOrg.id)
      expect(serialised).not.toContain(testOrg.registrations[0].id)
    })
  })

  describe('cross-sheet error capture', () => {
    const accreditationNumber = 'ACC-002'

    const exporterMetadata = {
      REGISTRATION_NUMBER: {
        value: 'REG-456',
        location: { sheet: 'Cover', row: 1, column: 'B' }
      },
      PROCESSING_TYPE: {
        value: 'EXPORTER',
        location: { sheet: 'Cover', row: 2, column: 'B' }
      },
      MATERIAL: {
        value: 'Paper_and_board',
        location: { sheet: 'Cover', row: 3, column: 'B' }
      },
      TEMPLATE_VERSION: {
        value: 5,
        location: { sheet: 'Cover', row: 4, column: 'B' }
      },
      ACCREDITATION_NUMBER: {
        value: accreditationNumber,
        location: { sheet: 'Cover', row: 5, column: 'B' }
      }
    }

    /**
     * @param {{ requiredHeaders: string[] }} schema - Only requiredHeaders is used, to fix the column order
     * @param {number} rowNumber
     * @param {Record<string, unknown>} overrides - Cell values keyed by header; absent headers default to null
     * @returns {{ rowNumber: number, values: unknown[] }}
     */
    const rowForTable = (schema, rowNumber, overrides) => ({
      rowNumber,
      values: schema.requiredHeaders.map((header) => overrides[header] ?? null)
    })

    it('should capture cell errors from every sheet, not just the first', async () => {
      const tableSchemas = tableSchemasOf(
        DEFAULT_TEMPLATE_YEAR,
        PROCESSING_TYPES.EXPORTER
      )
      const { updated } = await runValidation({
        registrationType: 'exporter',
        registrationWRN: 'REG-456',
        accreditationNumber,
        metadata: exporterMetadata,
        data: {
          RECEIVED_LOADS_FOR_EXPORT: {
            location: { sheet: 'Exported', row: 7, column: 'A' },
            headers: tableSchemas.RECEIVED_LOADS_FOR_EXPORT.requiredHeaders,
            rows: [
              rowForTable(tableSchemas.RECEIVED_LOADS_FOR_EXPORT, 8, {
                ROW_ID: 1000,
                DATE_RECEIVED_FOR_EXPORT: 'not-a-date'
              })
            ]
          },
          SENT_ON_LOADS: {
            location: { sheet: 'Sent on', row: 7, column: 'A' },
            headers: tableSchemas.SENT_ON_LOADS.requiredHeaders,
            rows: [
              rowForTable(tableSchemas.SENT_ON_LOADS, 8, {
                ROW_ID: 5000,
                DATE_LOAD_LEFT_SITE: 'not-a-date'
              })
            ]
          }
        }
      })

      const erroringSheets = updated.summaryLog.validation?.issues?.map(
        (issue) => issue.context?.location?.sheet
      )

      expect(updated.summaryLog.status).toBe(SUMMARY_LOG_STATUS.INVALID)
      expect(erroringSheets).toEqual(
        expect.arrayContaining(['Exported', 'Sent on'])
      )
    })
  })
})
