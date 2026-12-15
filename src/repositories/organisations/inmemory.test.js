import { beforeEach, describe, expect, it as base } from 'vitest'
import { createInMemoryOrganisationsRepository } from './inmemory.js'
import { testOrganisationsRepositoryContract } from './port.contract.js'
import {
  buildRegistration,
  prepareOrgUpdate,
  createOrganisationBuilders
} from './contract/test-data.js'
import {
  ACCREDITATION_STATUS,
  ORGANISATION_STATUS,
  REGISTRATION_STATUS
} from '#domain/organisations/model.js'
import { partialMock } from '#test/type-helpers.js'
import { createLaggingStores } from '#common/helpers/lagging-store.js'

const { buildOrganisation } = createOrganisationBuilders()

/** @import { OrganisationsRepositoryFactory } from './port.js' */
/** @import { LaggingStores } from '#common/helpers/lagging-store.js' */

const it = base.extend({
  laggingStores: async (
    // eslint-disable-next-line no-empty-pattern
    /** @type {object} */ {},
    /** @type {(laggingStores: LaggingStores) => Promise<void>} */ use
  ) => {
    await use(createLaggingStores())
  },
  organisationsRepository: async (
    /** @type {{ laggingStores: LaggingStores }} */ { laggingStores },
    /** @type {(factory: OrganisationsRepositoryFactory) => Promise<void>} */ use
  ) => {
    const factory = createInMemoryOrganisationsRepository([], laggingStores)
    await use(factory)
  }
})

describe('In-memory organisations repository', () => {
  describe('organisations repository contract', () => {
    testOrganisationsRepositoryContract(it)
  })

  describe('seeding', () => {
    it('refuses two seeded organisations with the same number', () => {
      const first = buildOrganisation()
      const second = buildOrganisation({
        organisationNumber: first.organisationNumber
      })

      expect(() =>
        createInMemoryOrganisationsRepository([
          partialMock(first),
          partialMock(second)
        ])
      ).toThrow(
        expect.objectContaining({
          isBoom: true,
          output: expect.objectContaining({ statusCode: 409 }),
          message: `Duplicate key conflict inserting organisation ${second.id} (orgId)`
        })
      )
    })
  })

  describe('replaceRegistrationOverseasSites', () => {
    let repository

    beforeEach(() => {
      const factory = createInMemoryOrganisationsRepository([])
      repository = factory()
    })

    it('sets entries on registration overseasSites', async () => {
      const organisation = buildOrganisation({
        registrations: [
          buildRegistration({
            wasteProcessingType: 'exporter',
            overseasSites: {}
          })
        ]
      })
      await repository.insert(organisation)

      const regId = organisation.registrations[0].id
      const entries = {
        '001': { overseasSiteId: 'site-aaa' },
        '002': { overseasSiteId: 'site-bbb' }
      }

      const success = await repository.replaceRegistrationOverseasSites(
        organisation.id,
        1,
        regId,
        entries
      )

      expect(success).toBe(true)

      const updated = await repository.findById(organisation.id, 2)
      const reg = updated.registrations.find((r) => r.id === regId)
      expect(reg.overseasSites['001']).toEqual({ overseasSiteId: 'site-aaa' })
      expect(reg.overseasSites['002']).toEqual({ overseasSiteId: 'site-bbb' })
    })

    it('replaces existing entries', async () => {
      const organisation = buildOrganisation({
        registrations: [
          buildRegistration({
            wasteProcessingType: 'exporter',
            overseasSites: { '001': { overseasSiteId: 'existing-site' } }
          })
        ]
      })
      await repository.insert(organisation)

      const regId = organisation.registrations[0].id
      const entries = {
        '002': { overseasSiteId: 'new-site' }
      }

      await repository.replaceRegistrationOverseasSites(
        organisation.id,
        1,
        regId,
        entries
      )

      const updated = await repository.findById(organisation.id, 2)
      const reg = updated.registrations.find((r) => r.id === regId)
      expect(reg.overseasSites).toEqual({
        '002': { overseasSiteId: 'new-site' }
      })
    })

    it('overwrites existing keys', async () => {
      const organisation = buildOrganisation({
        registrations: [
          buildRegistration({
            wasteProcessingType: 'exporter',
            overseasSites: { '001': { overseasSiteId: 'old-site' } }
          })
        ]
      })
      await repository.insert(organisation)

      const regId = organisation.registrations[0].id
      const entries = {
        '001': { overseasSiteId: 'new-site' }
      }

      await repository.replaceRegistrationOverseasSites(
        organisation.id,
        1,
        regId,
        entries
      )

      const updated = await repository.findById(organisation.id, 2)
      const reg = updated.registrations.find((r) => r.id === regId)
      expect(reg.overseasSites['001']).toEqual({ overseasSiteId: 'new-site' })
    })

    it('returns false on version conflict', async () => {
      const organisation = buildOrganisation({
        registrations: [
          buildRegistration({
            wasteProcessingType: 'exporter',
            overseasSites: {}
          })
        ]
      })
      await repository.insert(organisation)

      const regId = organisation.registrations[0].id
      const entries = { '001': { overseasSiteId: 'site-aaa' } }

      const success = await repository.replaceRegistrationOverseasSites(
        organisation.id,
        999,
        regId,
        entries
      )

      expect(success).toBe(false)
    })

    it('returns false when organisation not found', async () => {
      const success = await repository.replaceRegistrationOverseasSites(
        'nonexistent-id',
        1,
        'reg-id',
        { '001': { overseasSiteId: 'site-aaa' } }
      )

      expect(success).toBe(false)
    })

    it('returns false when registration not found', async () => {
      const organisation = buildOrganisation({
        registrations: [
          buildRegistration({
            wasteProcessingType: 'exporter',
            overseasSites: {}
          })
        ]
      })
      await repository.insert(organisation)

      const success = await repository.replaceRegistrationOverseasSites(
        organisation.id,
        1,
        'nonexistent-reg-id',
        { '001': { overseasSiteId: 'site-aaa' } }
      )

      expect(success).toBe(false)
    })

    it('initialises overseasSites when not present on registration', async () => {
      const organisation = buildOrganisation({
        registrations: [
          buildRegistration({
            wasteProcessingType: 'exporter',
            overseasSites: {}
          })
        ]
      })
      await repository.insert(organisation)

      // Remove overseasSites from internal storage to simulate missing field
      const storage = repository._getStorageForTesting()
      delete storage[0].registrations[0].overseasSites

      const regId = organisation.registrations[0].id
      const entries = { '001': { overseasSiteId: 'site-aaa' } }

      const success = await repository.replaceRegistrationOverseasSites(
        organisation.id,
        1,
        regId,
        entries
      )

      expect(success).toBe(true)

      const updated = await repository.findById(organisation.id, 2)
      const reg = updated.registrations.find((r) => r.id === regId)
      expect(reg.overseasSites['001']).toEqual({ overseasSiteId: 'site-aaa' })
    })
  })

  describe('In-memory specific: status field storage', () => {
    let repository

    beforeEach(() => {
      const factory = createInMemoryOrganisationsRepository([])
      repository = factory()
    })

    it('does not persist status field to storage', async () => {
      const organisation = buildOrganisation()
      await repository.insert(organisation)

      const orgReplacement = prepareOrgUpdate(organisation, {
        status: ORGANISATION_STATUS.REJECTED,
        registrations: [
          {
            ...organisation.registrations[0],
            status: REGISTRATION_STATUS.REJECTED
          }
        ],
        accreditations: [
          {
            ...organisation.accreditations[0],
            status: ACCREDITATION_STATUS.REJECTED
          }
        ]
      })
      await repository.replace(organisation.id, 1, orgReplacement)

      // Read directly from storage (bypassing repository enrichment)
      const storage = repository._getStorageForTesting()
      const storedOrg = storage.find((o) => o._id === organisation.id)

      expect(storedOrg.status).toBeUndefined()
      expect(storedOrg.registrations[0].status).toBeUndefined()
      expect(storedOrg.accreditations[0].status).toBeUndefined()
    })

    it('leaves storage untouched when a replace is rejected', async () => {
      const organisation = buildOrganisation()
      await repository.insert(organisation)

      const duplicated = organisation.registrations.map((registration) => ({
        ...registration,
        registrationNumber: 'REG12345'
      }))

      await expect(
        repository.replace(
          organisation.id,
          1,
          prepareOrgUpdate(organisation, { registrations: duplicated })
        )
      ).rejects.toThrow(/duplicate value/)

      const storage = repository._getStorageForTesting()
      const storedOrg = storage.find((o) => o._id === organisation.id)

      expect(storedOrg.registrations[0]).not.toHaveProperty(
        'registrationNumber'
      )
      expect(storedOrg.registrations[0]).not.toHaveProperty('status')
    })
  })

  describe('In-memory specific: reads lag writes', () => {
    let repository

    beforeEach(() => {
      const factory = createInMemoryOrganisationsRepository([])
      repository = factory()
    })

    /** @param {number} ms */
    const blockEventLoopFor = (ms) => {
      const until = performance.now() + ms
      while (performance.now() < until) {
        // hold the thread, as a slow synchronous task would
      }
    }

    it('does not see an insert straight away when read with no minimum version', async () => {
      const organisation = buildOrganisation()
      await repository.insert(organisation)

      await expect(repository.findById(organisation.id)).rejects.toMatchObject({
        output: { statusCode: 404 }
      })
    })

    it('reads an insert at its version even when the event loop is blocked longer than the budget', async () => {
      const organisation = buildOrganisation()
      await repository.insert(organisation)

      const reading = repository.findById(organisation.id, 1)
      blockEventLoopFor(50)

      await expect(reading).resolves.toMatchObject({ id: organisation.id })
    })
  })
})
