import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ObjectId } from 'mongodb'
import { upsertOrganisations } from './organisation-persistence.js'
import { partialMock } from '#test/type-helpers.js'

/** @import { OrganisationMigrationItem } from '#forms-submission-data/types.js' */
import { logger } from '#common/helpers/logging/logger.js'
import {
  LOGGING_EVENT_ACTIONS,
  LOGGING_EVENT_CATEGORIES
} from '#common/enums/index.js'

vi.mock('#common/helpers/logging/logger.js', () => ({
  logger: {
    info: vi.fn(),
    error: vi.fn()
  }
}))

vi.mock('#forms-submission-data/parsing-common/transform-utils.js', () => ({
  removeUndefinedValues: vi.fn((obj) => obj)
}))

const mockAuditIncrementalFormMigration = vi.fn()

vi.mock(
  '#forms-submission-data/auditing/incremental-form-migration.js',
  () => ({
    auditIncrementalFormMigration: (...args) =>
      mockAuditIncrementalFormMigration(...args)
  })
)

describe('upsertOrganisations', () => {
  let organisationAdministrationRepository
  let systemLogsRepository

  const org1Id = new ObjectId()
  const org2Id = new ObjectId()

  beforeEach(() => {
    organisationAdministrationRepository = {
      insert: vi.fn(),
      replace: vi.fn(),
      findById: vi.fn()
    }
    systemLogsRepository = {
      insert: vi.fn()
    }
    vi.clearAllMocks()
  })

  describe('persistence scenarios', () => {
    it('should insert and update organisations successfully', async () => {
      const org2IdStr = org2Id.toString()
      const previousOrg = { id: org2IdStr, version: 1, orgId: 500002 }
      const updatedOrg = {
        id: org2IdStr,
        version: 2,
        orgId: 500002,
        name: 'Updated'
      }

      /** @type {OrganisationMigrationItem[]} */
      const organisations = [
        {
          value: partialMock({ id: org1Id.toString(), orgId: 500001 }),
          operation: 'insert'
        },
        {
          value: partialMock(updatedOrg),
          operation: 'update'
        }
      ]
      organisationAdministrationRepository.insert.mockResolvedValue()
      organisationAdministrationRepository.replace.mockResolvedValue(7)
      organisationAdministrationRepository.findById
        .mockResolvedValueOnce(previousOrg) // Before update
        .mockResolvedValueOnce(updatedOrg) // After update

      const result = await upsertOrganisations(
        organisationAdministrationRepository,
        systemLogsRepository,
        organisations
      )

      expect(organisationAdministrationRepository.insert).toHaveBeenCalledTimes(
        1
      )
      expect(
        organisationAdministrationRepository.replace
      ).toHaveBeenCalledTimes(1)
      expect(
        organisationAdministrationRepository.findById
      ).toHaveBeenCalledTimes(2)
      expect(result).toEqual({
        successful: [
          { success: true, id: org1Id.toString(), action: 'inserted' },
          { success: true, id: org2IdStr, action: 'updated' }
        ],
        failed: []
      })
      expect(logger.info).toHaveBeenCalledWith({
        message:
          'Persisted transformed submissions: 2/2 organisations processed (1 inserted, 1 updated, 0 failed)'
      })

      // Verify findById was called correctly
      expect(
        organisationAdministrationRepository.findById
      ).toHaveBeenCalledTimes(2)
      expect(
        organisationAdministrationRepository.findById
      ).toHaveBeenNthCalledWith(1, org2IdStr) // Before update
      expect(
        organisationAdministrationRepository.findById
      ).toHaveBeenNthCalledWith(2, org2IdStr, 7) // After update, at the version replace returned

      // Verify audit was called for the update
      expect(mockAuditIncrementalFormMigration).toHaveBeenCalledTimes(1)
      expect(mockAuditIncrementalFormMigration).toHaveBeenCalledWith(
        systemLogsRepository,
        org2IdStr,
        previousOrg,
        updatedOrg
      )
    })

    it('should handle insert failure and log error', async () => {
      const org1IdStr = org1Id.toString()
      /** @type {OrganisationMigrationItem[]} */
      const organisations = [
        {
          value: partialMock({ id: org1IdStr, orgId: 500001 }),
          operation: 'insert'
        }
      ]
      const error = new Error('Insert failed')
      organisationAdministrationRepository.insert.mockRejectedValue(error)

      const result = await upsertOrganisations(
        organisationAdministrationRepository,
        systemLogsRepository,
        organisations
      )

      expect(result).toEqual({
        successful: [],
        failed: [{ success: false, id: org1IdStr, phase: 'insert' }]
      })
      expect(logger.error).toHaveBeenCalledWith({
        err: error,
        message: 'Error inserting organisation',
        event: {
          category: LOGGING_EVENT_CATEGORIES.DB,
          action: LOGGING_EVENT_ACTIONS.DATA_MIGRATION_FAILURE,
          reference: org1IdStr
        }
      })
      expect(logger.info).toHaveBeenCalledWith({
        message:
          'Persisted transformed submissions: 0/1 organisations processed (0 inserted, 0 updated, 1 failed)'
      })
    })

    it('fails only the insert whose orgId is not an organisation number', async () => {
      const org1IdStr = org1Id.toString()
      const org2IdStr = org2Id.toString()
      /** @type {OrganisationMigrationItem[]} */
      const organisations = [
        {
          value: partialMock({ id: org1IdStr, orgId: 0 }),
          operation: 'insert'
        },
        {
          value: partialMock({ id: org2IdStr, orgId: 500002 }),
          operation: 'insert'
        }
      ]
      organisationAdministrationRepository.insert.mockResolvedValue()

      const result = await upsertOrganisations(
        organisationAdministrationRepository,
        systemLogsRepository,
        organisations
      )

      expect(result).toEqual({
        successful: [{ success: true, id: org2IdStr, action: 'inserted' }],
        failed: [{ success: false, id: org1IdStr, phase: 'insert' }]
      })
      expect(organisationAdministrationRepository.insert).toHaveBeenCalledTimes(
        1
      )
    })

    it('should handle update failure and log error', async () => {
      const org1IdStr = org1Id.toString()
      const previousOrg = { id: org1IdStr, version: 1, orgId: 500001 }
      /** @type {OrganisationMigrationItem[]} */
      const organisations = [
        {
          value: partialMock({ id: org1IdStr, version: 1, orgId: 500001 }),
          operation: 'update'
        }
      ]
      const error = new Error('Version conflict')
      organisationAdministrationRepository.findById.mockResolvedValue(
        previousOrg
      )
      organisationAdministrationRepository.replace.mockRejectedValue(error)

      const result = await upsertOrganisations(
        organisationAdministrationRepository,
        systemLogsRepository,
        organisations
      )

      expect(result).toEqual({
        successful: [],
        failed: [{ success: false, id: org1IdStr, phase: 'update' }]
      })
      expect(logger.error).toHaveBeenCalledWith({
        err: error,
        message: 'Error updating organisation',
        event: {
          category: LOGGING_EVENT_CATEGORIES.DB,
          action: LOGGING_EVENT_ACTIONS.DATA_MIGRATION_FAILURE,
          reference: org1IdStr
        }
      })
      expect(logger.info).toHaveBeenCalledWith({
        message:
          'Persisted transformed submissions: 0/1 organisations processed (0 inserted, 0 updated, 1 failed)'
      })

      expect(
        organisationAdministrationRepository.findById
      ).toHaveBeenCalledTimes(1)
      expect(
        organisationAdministrationRepository.findById
      ).toHaveBeenCalledWith(org1IdStr)

      // Verify audit was NOT called on failure
      expect(mockAuditIncrementalFormMigration).not.toHaveBeenCalled()
    })

    it('should handle mixed success and failure', async () => {
      const org1IdStr = org1Id.toString()
      const org2IdStr = org2Id.toString()
      const previousOrg = { id: org2IdStr, version: 1, orgId: 500002 }
      const updatedOrg = { id: org2IdStr, version: 2, orgId: 500002 }

      /** @type {OrganisationMigrationItem[]} */
      const organisations = [
        {
          value: partialMock({ id: org1IdStr, orgId: 500001 }),
          operation: 'insert'
        },
        {
          value: partialMock(updatedOrg),
          operation: 'update'
        }
      ]
      organisationAdministrationRepository.insert.mockRejectedValue(
        new Error('Failed')
      )
      organisationAdministrationRepository.replace.mockResolvedValue(7)
      organisationAdministrationRepository.findById
        .mockResolvedValueOnce(previousOrg)
        .mockResolvedValueOnce(updatedOrg)

      const result = await upsertOrganisations(
        organisationAdministrationRepository,
        systemLogsRepository,
        organisations
      )

      expect(result).toEqual({
        successful: [{ success: true, id: org2IdStr, action: 'updated' }],
        failed: [{ success: false, id: org1IdStr, phase: 'insert' }]
      })
      expect(logger.info).toHaveBeenCalledWith({
        message:
          'Persisted transformed submissions: 1/2 organisations processed (0 inserted, 1 updated, 1 failed)'
      })

      // Verify findById was called twice for the successful update only
      expect(
        organisationAdministrationRepository.findById
      ).toHaveBeenCalledTimes(2)
      expect(
        organisationAdministrationRepository.findById
      ).toHaveBeenNthCalledWith(1, org2IdStr) // Before update
      expect(
        organisationAdministrationRepository.findById
      ).toHaveBeenNthCalledWith(2, org2IdStr, 7) // After update, at the version replace returned

      // Verify audit was called once for the successful update
      expect(mockAuditIncrementalFormMigration).toHaveBeenCalledTimes(1)
      expect(mockAuditIncrementalFormMigration).toHaveBeenCalledWith(
        systemLogsRepository,
        org2IdStr,
        previousOrg,
        updatedOrg
      )
    })
  })
})
