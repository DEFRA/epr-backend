import { describe, beforeEach, expect } from 'vitest'
import { randomUUID } from 'node:crypto'
import {
  calculateExpiresAt,
  SUMMARY_LOG_STATUS,
  transitionStatus
} from '#summary-logs/domain/status.js'
import { emptyLoadsByReportingPeriod } from '#summary-logs/domain/loads-by-period-status-schema.js'
import {
  buildAffectedLaterYearRows,
  buildPreviousYearCorrectionsAfterDeadline,
  buildFile,
  buildPendingFile,
  buildSummaryLogCommit,
  summaryLogFactory
} from './test-data.js'
import { seedSummaryLog, seedSummaryLogUpdate } from './test-helpers.js'

export const testUpdateBehaviour = (it) => {
  describe('update', () => {
    let repository

    beforeEach(
      async (
        /** @type {{ summaryLogsRepository: import('../port.js').SummaryLogsRepository }} */ {
          summaryLogsRepository
        }
      ) => {
        repository = summaryLogsRepository
      }
    )

    describe('basic behaviour', () => {
      it('updates an existing summary log', async () => {
        const id = `contract-update-${randomUUID()}`
        const summaryLog = summaryLogFactory.preprocessing({
          file: buildPendingFile({ name: 'scanning.xlsx' })
        })

        const current = await seedSummaryLog(repository, id, summaryLog)

        await repository.update(id, current.version, {
          ...transitionStatus(
            current.summaryLog,
            SUMMARY_LOG_STATUS.VALIDATING
          ),
          file: buildFile({
            id: summaryLog.file.id,
            name: summaryLog.file.name
          })
        })

        const found = await repository.findById(id, current.version + 1)
        expect(found.summaryLog.status).toBe(SUMMARY_LOG_STATUS.VALIDATING)
        expect(found.summaryLog.file.status).toBe('complete')
        expect(found.summaryLog.file.uri).toBe('s3://test-bucket/test-key')
      })

      it('returns the version it wrote', async () => {
        const id = `contract-update-version-${randomUUID()}`
        const summaryLog = summaryLogFactory.preprocessing({
          file: buildPendingFile()
        })

        const current = await seedSummaryLog(repository, id, summaryLog)

        const written = await repository.update(
          id,
          current.version,
          transitionStatus(current.summaryLog, SUMMARY_LOG_STATUS.VALIDATING)
        )

        expect(written.version).toBe(current.version + 1)
      })

      it('throws not found error when updating non-existent ID', async () => {
        const id = `contract-nonexistent-${randomUUID()}`

        await expect(
          repository.update(id, 1, {
            status: SUMMARY_LOG_STATUS.VALIDATING,
            expiresAt: calculateExpiresAt(SUMMARY_LOG_STATUS.VALIDATING)
          })
        ).rejects.toMatchObject({
          isBoom: true,
          output: { statusCode: 404 }
        })
      })

      it('preserves existing fields not included in update', async () => {
        const id = `contract-preserve-${randomUUID()}`

        const current = await seedSummaryLog(
          repository,
          id,
          summaryLogFactory.preprocessing({
            organisationNumber: '500123',
            registrationNumber: 'R25SR500010456PL',
            file: buildPendingFile()
          })
        )

        await repository.update(
          id,
          current.version,
          transitionStatus(current.summaryLog, SUMMARY_LOG_STATUS.REJECTED)
        )

        const found = await repository.findById(id, current.version + 1)
        expect(found.summaryLog.status).toBe(SUMMARY_LOG_STATUS.REJECTED)
        expect(found.summaryLog.organisationNumber).toBe('500123')
        expect(found.summaryLog.registrationNumber).toBe('R25SR500010456PL')
      })

      it('stores no organisation or registration ids an update names', async () => {
        const id = `contract-update-without-ids-${randomUUID()}`

        const current = await seedSummaryLog(
          repository,
          id,
          summaryLogFactory.validating()
        )

        await repository.update(id, current.version, {
          ...transitionStatus(current.summaryLog, SUMMARY_LOG_STATUS.INVALID),
          organisationId: 'org-123',
          registrationId: 'reg-456'
        })

        const found = await repository.findById(id, current.version + 1)
        expect(found.summaryLog).not.toHaveProperty('organisationId')
        expect(found.summaryLog).not.toHaveProperty('registrationId')
      })

      it('keeps the commit validation saves', async () => {
        const id = `contract-update-commit-${randomUUID()}`
        const commit = buildSummaryLogCommit({
          contextHash: 'ab'.repeat(32),
          payload: { creditTotal: 12.5, decemberCreditTotal: 2.5 },
          counts: { created: 2, updated: 1, decemberWasteRowCount: 1 }
        })

        const current = await seedSummaryLog(
          repository,
          id,
          summaryLogFactory.validating()
        )

        await repository.update(id, current.version, {
          ...transitionStatus(current.summaryLog, SUMMARY_LOG_STATUS.VALIDATED),
          commit
        })

        const found = await repository.findById(id, current.version + 1)
        expect(found.summaryLog.commit).toEqual(commit)
      })

      it('keeps the affected later-year rows validation saves', async () => {
        const id = `contract-update-affected-later-year-rows-${randomUUID()}`
        const affectedLaterYearRows = buildAffectedLaterYearRows()

        const current = await seedSummaryLog(
          repository,
          id,
          summaryLogFactory.validating()
        )

        await repository.update(id, current.version, {
          ...transitionStatus(current.summaryLog, SUMMARY_LOG_STATUS.VALIDATED),
          affectedLaterYearRows
        })

        const found = await repository.findById(id, current.version + 1)
        expect(found.summaryLog.affectedLaterYearRows).toEqual(
          affectedLaterYearRows
        )
      })

      it('keeps the previous-year corrections after the deadline validation saves', async () => {
        const id = `contract-update-previous-year-corrections-${randomUUID()}`
        const previousYearCorrectionsAfterDeadline =
          buildPreviousYearCorrectionsAfterDeadline()

        const current = await seedSummaryLog(
          repository,
          id,
          summaryLogFactory.validating()
        )

        await repository.update(id, current.version, {
          ...transitionStatus(current.summaryLog, SUMMARY_LOG_STATUS.VALIDATED),
          previousYearCorrectionsAfterDeadline
        })

        const found = await repository.findById(id, current.version + 1)
        expect(found.summaryLog.previousYearCorrectionsAfterDeadline).toEqual(
          previousYearCorrectionsAfterDeadline
        )
      })
    })

    describe('validation', () => {
      describe('id parameter', () => {
        it('rejects null id', async () => {
          await expect(
            repository.update(null, 1, {
              status: SUMMARY_LOG_STATUS.VALIDATING,
              expiresAt: calculateExpiresAt(SUMMARY_LOG_STATUS.VALIDATING)
            })
          ).rejects.toThrow(/id/)
        })

        it('rejects undefined id', async () => {
          await expect(
            repository.update(undefined, 1, {
              status: SUMMARY_LOG_STATUS.VALIDATING,
              expiresAt: calculateExpiresAt(SUMMARY_LOG_STATUS.VALIDATING)
            })
          ).rejects.toThrow(/id/)
        })

        it('rejects empty string id', async () => {
          await expect(
            repository.update('', 1, {
              status: SUMMARY_LOG_STATUS.VALIDATING,
              expiresAt: calculateExpiresAt(SUMMARY_LOG_STATUS.VALIDATING)
            })
          ).rejects.toThrow(/id/)
        })

        it('rejects number id', async () => {
          const invalidNumberId = 123
          await expect(
            repository.update(invalidNumberId, 1, {
              status: SUMMARY_LOG_STATUS.VALIDATING,
              expiresAt: calculateExpiresAt(SUMMARY_LOG_STATUS.VALIDATING)
            })
          ).rejects.toThrow(/id/)
        })

        it('rejects object id', async () => {
          await expect(
            repository.update({}, 1, {
              status: SUMMARY_LOG_STATUS.VALIDATING,
              expiresAt: calculateExpiresAt(SUMMARY_LOG_STATUS.VALIDATING)
            })
          ).rejects.toThrow(/id/)
        })
      })

      describe('updates parameter', () => {
        it('strips unknown fields from updates', async () => {
          const id = `contract-strip-update-${randomUUID()}`
          const current = await seedSummaryLog(
            repository,
            id,
            summaryLogFactory.validating()
          )

          await repository.update(id, current.version, {
            ...transitionStatus(
              current.summaryLog,
              SUMMARY_LOG_STATUS.VALIDATED
            ),
            hackerField: 'DROP TABLE users;',
            evilField: 'rm -rf /'
          })

          const found = await repository.findById(id, current.version + 1)
          expect(found.summaryLog.hackerField).toBeUndefined()
          expect(found.summaryLog.evilField).toBeUndefined()
          expect(found.summaryLog.status).toBe(SUMMARY_LOG_STATUS.VALIDATED)
        })

        it('leaves periodsRequiringResubmission absent when an update omits it', async () => {
          const id = `contract-no-resubmission-periods-${randomUUID()}`
          const current = await seedSummaryLog(
            repository,
            id,
            summaryLogFactory.validating()
          )
          const { periodsRequiringResubmission: _omitted, ...loads } =
            emptyLoadsByReportingPeriod()

          await repository.update(id, current.version, {
            ...transitionStatus(
              current.summaryLog,
              SUMMARY_LOG_STATUS.VALIDATED
            ),
            loadsByReportingPeriod: loads
          })

          const found = await repository.findById(id, current.version + 1)
          expect(found.summaryLog.loadsByReportingPeriod).toBeDefined()
          expect(found.summaryLog.loadsByReportingPeriod).not.toHaveProperty(
            'periodsRequiringResubmission'
          )
        })

        it('rejects update with invalid status', async () => {
          const id = `contract-invalid-update-status-${randomUUID()}`
          await seedSummaryLog(repository, id, summaryLogFactory.validating())

          await expect(
            repository.update(id, 1, {
              status: 'invalid-status',
              expiresAt: new Date()
            })
          ).rejects.toThrow(/status/)
        })

        it('rejects update with null status', async () => {
          const id = `contract-null-status-${randomUUID()}`
          await seedSummaryLog(repository, id, summaryLogFactory.validating())

          await expect(
            repository.update(id, 1, { status: null, expiresAt: new Date() })
          ).rejects.toThrow(/status/)
        })

        it('rejects update with empty file object', async () => {
          const id = `contract-empty-file-${randomUUID()}`
          await seedSummaryLog(repository, id, summaryLogFactory.validating())

          await expect(repository.update(id, 1, { file: {} })).rejects.toThrow(
            /file/
          )
        })

        it('rejects update with file missing required fields', async () => {
          const id = `contract-file-missing-fields-${randomUUID()}`
          await seedSummaryLog(repository, id, summaryLogFactory.validating())

          await expect(
            repository.update(id, 1, {
              file: { name: 'test.xlsx' }
            })
          ).rejects.toThrow(/id/)
        })
      })

      describe('validation field', () => {
        it('updates and retrieves validation counts', async () => {
          const id = `contract-validation-counts-${randomUUID()}`

          const current = await seedSummaryLog(
            repository,
            id,
            summaryLogFactory.validating()
          )

          await repository.update(id, current.version, {
            ...transitionStatus(current.summaryLog, SUMMARY_LOG_STATUS.INVALID),
            validation: {
              issues: [],
              counts: { fatal: 22, error: 0, warning: 0, total: 22 }
            }
          })

          const found = await repository.findById(id, current.version + 1)

          expect(found.summaryLog.validation.counts).toEqual({
            fatal: 22,
            error: 0,
            warning: 0,
            total: 22
          })
        })

        it('updates and retrieves validation issues', async () => {
          const id = `contract-validation-${randomUUID()}`

          const current = await seedSummaryLog(
            repository,
            id,
            summaryLogFactory.validating()
          )

          await repository.update(id, current.version, {
            ...transitionStatus(current.summaryLog, SUMMARY_LOG_STATUS.INVALID),
            validation: {
              issues: [
                {
                  severity: 'fatal',
                  category: 'technical',
                  message: 'Test error',
                  context: { field: 'PROCESSING_TYPE' }
                }
              ]
            }
          })

          const found = await repository.findById(id, current.version + 1)
          expect(found.summaryLog.validation.issues).toHaveLength(1)
          expect(found.summaryLog.validation.issues[0]).toMatchObject({
            severity: 'fatal',
            category: 'technical',
            message: 'Test error',
            context: { field: 'PROCESSING_TYPE' }
          })
        })

        it('updates and retrieves validation with empty issues array', async () => {
          const id = `contract-validation-empty-${randomUUID()}`

          const current = await seedSummaryLog(
            repository,
            id,
            summaryLogFactory.validating()
          )

          await repository.update(id, current.version, {
            ...transitionStatus(
              current.summaryLog,
              SUMMARY_LOG_STATUS.VALIDATED
            ),
            validation: {
              issues: []
            }
          })

          const found = await repository.findById(id, current.version + 1)
          expect(found.summaryLog.validation.issues).toEqual([])
        })

        it('updates and retrieves validation with multiple issues', async () => {
          const id = `contract-validation-multiple-${randomUUID()}`

          const current = await seedSummaryLog(
            repository,
            id,
            summaryLogFactory.validating()
          )

          await repository.update(id, current.version, {
            ...transitionStatus(current.summaryLog, SUMMARY_LOG_STATUS.INVALID),
            validation: {
              issues: [
                {
                  severity: 'fatal',
                  category: 'business',
                  message: 'Type mismatch',
                  context: { path: 'meta.PROCESSING_TYPE' }
                },
                {
                  severity: 'fatal',
                  category: 'technical',
                  message: 'Invalid format',
                  context: { path: 'meta.MATERIAL' }
                }
              ]
            }
          })

          const found = await repository.findById(id, current.version + 1)
          expect(found.summaryLog.validation.issues).toHaveLength(2)
          expect(found.summaryLog.validation.issues[0].category).toBe(
            'business'
          )
          expect(found.summaryLog.validation.issues[1].category).toBe(
            'technical'
          )
        })

        it('updates and retrieves validation issues with optional code field', async () => {
          const id = `contract-validation-code-${randomUUID()}`

          const current = await seedSummaryLog(
            repository,
            id,
            summaryLogFactory.validating()
          )

          await repository.update(id, current.version, {
            ...transitionStatus(current.summaryLog, SUMMARY_LOG_STATUS.INVALID),
            validation: {
              issues: [
                {
                  severity: 'fatal',
                  category: 'technical',
                  message: 'Missing required field',
                  code: 'MISSING_REQUIRED_FIELD',
                  context: { field: 'REGISTRATION_NUMBER' }
                }
              ]
            }
          })

          const found = await repository.findById(id, current.version + 1)
          expect(found.summaryLog.validation.issues[0]).toMatchObject({
            severity: 'fatal',
            category: 'technical',
            message: 'Missing required field',
            code: 'MISSING_REQUIRED_FIELD',
            context: { field: 'REGISTRATION_NUMBER' }
          })
        })

        it('preserves validation issues when updating other fields', async () => {
          const id = `contract-preserve-validation-${randomUUID()}`

          const seeded = await seedSummaryLog(
            repository,
            id,
            summaryLogFactory.validating()
          )

          // First update: add validation issues
          const current = await seedSummaryLogUpdate(
            repository,
            id,
            seeded.version,
            {
              ...transitionStatus(
                seeded.summaryLog,
                SUMMARY_LOG_STATUS.INVALID
              ),
              validation: {
                issues: [
                  {
                    severity: 'fatal',
                    category: 'business',
                    message: 'Original error',
                    context: {}
                  }
                ]
              }
            }
          )

          // Second update: update file name only
          await repository.update(id, current.version, {
            file: {
              ...current.summaryLog.file,
              name: 'updated-filename.xlsx'
            }
          })

          const found = await repository.findById(id, current.version + 1)
          expect(found.summaryLog.file.name).toBe('updated-filename.xlsx')
          expect(found.summaryLog.validation.issues).toHaveLength(1)
          expect(found.summaryLog.validation.issues[0].message).toBe(
            'Original error'
          )
        })
      })
    })
  })
}
