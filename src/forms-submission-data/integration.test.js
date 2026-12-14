import exporterAccreditation from '#data/fixtures/ea/accreditation/exporter.json' with { type: 'json' }
import reprocessorGlassAccreditation from '#data/fixtures/ea/accreditation/reprocessor-glass.json' with { type: 'json' }
import { logger } from '#common/helpers/logging/logger.js'
import { MATERIAL } from '#domain/organisations/model.js'
import { toOrganisationNumber } from '#domain/organisations/numbers.js'
import { createInMemoryFormsFileUploadsRepository } from '#forms-submission-data/file-uploads/inmemory.js'
import { createInMemoryFormSubmissionsRepository } from '#forms-submission-data/repository/inmemory.js'
import { createInMemoryOrganisationsRepository } from '#repositories/organisations/inmemory.js'
import { createInMemorySystemLogsRepository } from '#system-logs/test-support.js'
import { readdirSync, readFileSync } from 'fs'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import { createFormDataMigrator } from './migration/migration-orchestrator.js'
import { createLaggingStores } from '#common/helpers/lagging-store.js'

describe('Migration Integration Tests with Fixtures', () => {
  let sharedOrganisationsRepo
  let sharedSystemLogsRepo
  /** @type {import('#common/helpers/lagging-store.js').LaggingStores} */
  let laggingStores
  const formsFileUploadsRepo = createInMemoryFormsFileUploadsRepository()

  async function readFixtureOrganisations() {
    await laggingStores.settled()
    const organisationNumbers = loadFixtures('organisation').map((fixture) =>
      toOrganisationNumber(String(fixture.orgId))
    )
    return sharedOrganisationsRepo.findByOrganisationNumbers(
      organisationNumbers
    )
  }

  function loadFixtures(fixtureType) {
    const fixturesDir = join(
      process.cwd(),
      `src/data/fixtures/ea/${fixtureType}`
    )
    const fixtureFiles = readdirSync(fixturesDir).filter((file) =>
      file.endsWith('.json')
    )

    return fixtureFiles.map((filename) => {
      const filePath = join(fixturesDir, filename)
      return JSON.parse(readFileSync(filePath, 'utf-8'))
    })
  }

  async function verifyIncrementalMigrationAudit(
    organisationId,
    expectedAccreditationsCount
  ) {
    const { systemLogs: orgLogs } = await sharedSystemLogsRepo.find({
      organisationId,
      limit: 1000
    })
    expect(orgLogs.length).toBeGreaterThan(0)

    const incrementalMigrationLogs = orgLogs.filter(
      (log) => log.event?.action === 'incremental-form-migration'
    )
    expect(incrementalMigrationLogs.length).toBeGreaterThan(0)

    // Verify the audit log contains correct state transitions
    const latestLog =
      incrementalMigrationLogs[incrementalMigrationLogs.length - 1]
    const { previous, next } = latestLog.context

    // Verify previous state had no accreditations
    expect(previous.accreditations || []).toHaveLength(0)

    // Verify next state has expected accreditations count
    expect(next.accreditations).toHaveLength(expectedAccreditationsCount)
  }

  beforeAll(() => {
    laggingStores = createLaggingStores()
    sharedOrganisationsRepo = createInMemoryOrganisationsRepository(
      [],
      laggingStores
    )()
    sharedSystemLogsRepo =
      createInMemorySystemLogsRepository(laggingStores)(logger)
  })

  function createFormsRepo(includeAllAccreditations) {
    const accrFixtures = loadFixtures('accreditation')
    const orgFixtures = loadFixtures('organisation')
    const regFixtures = loadFixtures('registration')

    const accreditations = includeAllAccreditations ? accrFixtures : []

    const orgFormSubmissions = orgFixtures.map((fixture) => ({
      id: fixture._id.$oid,
      orgId: fixture.orgId,
      rawSubmissionData: fixture.rawSubmissionData
    }))

    const regFormSubmissions = regFixtures.map((fixture) => ({
      id: fixture._id.$oid,
      orgId: fixture.orgId,
      rawSubmissionData: fixture.rawSubmissionData
    }))

    const accFormSubmissions = accreditations.map((fixture) => ({
      id: fixture._id.$oid,
      orgId: fixture.orgId,
      rawSubmissionData: fixture.rawSubmissionData
    }))

    return createInMemoryFormSubmissionsRepository(
      accFormSubmissions,
      regFormSubmissions,
      orgFormSubmissions
    )()
  }

  describe('Incremental migration', () => {
    it('Part 1: Initial migration without any accreditations', async () => {
      const formsRepo = createFormsRepo(false)

      // Run initial migration
      const formsDataMigration = createFormDataMigrator(
        formsRepo,
        sharedOrganisationsRepo,
        sharedSystemLogsRepo,
        formsFileUploadsRepo
      )
      await formsDataMigration.migrate()

      // Verify organisations were created
      const allOrgs = await readFixtureOrganisations()
      expect(allOrgs).toHaveLength(8)

      // Create a map of organisations by number for easy lookup
      const orgsByNumber = allOrgs.reduce(
        (map, org) => map.set(org.organisationNumber, org),
        new Map()
      )

      // Count total registrations across all orgs
      // Glass exporter with "Both" processes is split into remelt + other = 4 total
      const totalRegistrations = allOrgs.reduce(
        (count, org) => count + (org.registrations?.length || 0),
        0
      )
      expect(totalRegistrations).toBe(4)

      // Count total accreditations across all orgs (should be 0 - no accreditations yet)
      const totalAccreditations = allOrgs.reduce(
        (count, org) => count + (org.accreditations?.length || 0),
        0
      )
      expect(totalAccreditations).toBe(0)

      // Verify registrations count by org
      // Glass exporter with "Both" processes is split into remelt + other
      const org503181 = orgsByNumber.get('503181')
      expect(org503181).toBeDefined()
      expect(org503181.registrations).toHaveLength(2)

      const org503176 = orgsByNumber.get('503176')
      expect(org503176).toBeDefined()
      expect(org503176.registrations).toHaveLength(2)

      const org503177 = orgsByNumber.get('503177')
      expect(org503177).toBeDefined()
    })

    it('Part 2: Add all accreditations', async () => {
      const formsRepo = createFormsRepo(true)

      // Run migration again with all accreditations
      const formsDataMigration = createFormDataMigrator(
        formsRepo,
        sharedOrganisationsRepo,
        sharedSystemLogsRepo,
        formsFileUploadsRepo
      )
      await formsDataMigration.migrate()

      // Wait for stale cache to sync (in-memory repo uses setImmediate)
      await new Promise((resolve) => setImmediate(resolve))

      // Verify all accreditations are now present
      const allOrgs = await readFixtureOrganisations()
      expect(allOrgs).toHaveLength(8)

      const totalAccreditations = allOrgs.reduce(
        (count, org) => count + (org.accreditations?.length || 0),
        0
      )
      // exporter-without-registration (org 503177) has both glass processes,
      // so its single accreditation is split into remelt + other = 7 total
      // (includes reprocessor-steel-blank-page-titles for org 503176 - PAE-1830)
      expect(totalAccreditations).toBe(7)

      const org503181 = allOrgs.find((o) => o.organisationNumber === '503181')
      expect(org503181.accreditations).toHaveLength(1)
      // Registration is split into remelt + other (source submission selected "Both"),
      // but the accreditation only covers "Glass other", so only that sibling links;
      // the "Glass re-melt" sibling has no matching accreditation and stays unlinked.
      const glassOtherReg = org503181.registrations.find(
        (reg) => reg.glassRecyclingProcess?.[0] === 'glass_other'
      )
      const glassRemeltReg = org503181.registrations.find(
        (reg) => reg.glassRecyclingProcess?.[0] === 'glass_re_melt'
      )
      expect(glassOtherReg.accreditationId).toBe(exporterAccreditation._id.$oid)
      expect(glassRemeltReg.accreditationId).toBeUndefined()

      const org503176 = allOrgs.find((o) => o.organisationNumber === '503176')
      expect(org503176.accreditations).toHaveLength(4)
      const glassReg = org503176.registrations.find(
        (r) => r.material === MATERIAL.GLASS
      )
      expect(glassReg.accreditationId).toBe(
        reprocessorGlassAccreditation._id.$oid
      )

      await verifyIncrementalMigrationAudit(org503181.id, 1)
      await verifyIncrementalMigrationAudit(org503176.id, 4)
    })
  })
})
