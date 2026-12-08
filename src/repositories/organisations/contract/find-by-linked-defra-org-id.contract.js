import crypto from 'node:crypto'
import { beforeEach, describe, expect } from 'vitest'
import { prepareOrgUpdate } from './test-data.js'
import { insertReadable } from './insert-readable.js'

/** @import { OrganisationBuilders } from './test-data.js' */

/**
 * Builds a valid linkedDefraOrganisation object that passes schema validation
 * @param {string} orgId - The Defra organisation ID (UUID)
 * @param {string} orgName - The organisation name
 * @returns {Object} Valid linkedDefraOrganisation object
 */
const buildLinkedDefraOrg = (orgId, orgName) => ({
  orgId,
  orgName,
  linkedBy: {
    email: 'linker@example.com',
    id: crypto.randomUUID()
  },
  linkedAt: new Date().toISOString()
})

export const testFindByLinkedDefraOrgIdBehaviour = (it) => {
  describe('findByLinkedDefraOrgId', () => {
    let repository
    /** @type {OrganisationBuilders['buildOrganisation']} */
    let buildOrganisation

    beforeEach(
      async (
        /** @type {{ organisationsRepository: import("../port.js").OrganisationsRepositoryFactory, organisationBuilders: OrganisationBuilders }} */ {
          organisationsRepository,
          organisationBuilders
        }
      ) => {
        repository = await organisationsRepository()
        buildOrganisation = organisationBuilders.buildOrganisation
      }
    )

    it('returns null when no organisation is linked to the Defra org ID', async () => {
      const result = await repository.findByLinkedDefraOrgId(
        crypto.randomUUID()
      )

      expect(result).toBeNull()
    })

    it('returns null when organisations exist but none are linked', async () => {
      const org = buildOrganisation()
      await insertReadable(repository, org)

      const result = await repository.findByLinkedDefraOrgId(
        crypto.randomUUID()
      )

      expect(result).toBeNull()
    })

    it('returns the organisation linked to the specified Defra org ID', async () => {
      const defraOrgId = crypto.randomUUID()
      const linkedDefraOrganisation = buildLinkedDefraOrg(
        defraOrgId,
        'Test Defra Org'
      )
      const org = buildOrganisation({ linkedDefraOrganisation })
      await insertReadable(repository, org)

      const result = await repository.findByLinkedDefraOrgId(defraOrgId)

      expect(result).toMatchObject({
        id: org.id,
        organisationNumber: org.organisationNumber,
        linkedDefraOrganisation: {
          orgId: defraOrgId,
          orgName: 'Test Defra Org'
        }
      })
    })

    it('returns only the summary fields and the link', async () => {
      const defraOrgId = crypto.randomUUID()
      const linkedDefraOrganisation = buildLinkedDefraOrg(
        defraOrgId,
        'Test Defra Org'
      )
      const org = buildOrganisation({ linkedDefraOrganisation })
      await insertReadable(repository, org)

      const result = await repository.findByLinkedDefraOrgId(defraOrgId)

      expect(result).toEqual({
        id: org.id,
        organisationNumber: org.organisationNumber,
        companyDetails: { name: org.companyDetails.name },
        status: 'created',
        linkedDefraOrganisation
      })
    })

    it('returns only the organisation matching the Defra org ID when multiple exist', async () => {
      const defraOrgId1 = crypto.randomUUID()
      const defraOrgId2 = crypto.randomUUID()

      const org1 = buildOrganisation({
        linkedDefraOrganisation: buildLinkedDefraOrg(defraOrgId1, 'Org One')
      })
      const org2 = buildOrganisation({
        linkedDefraOrganisation: buildLinkedDefraOrg(defraOrgId2, 'Org Two')
      })
      const org3 = buildOrganisation() // Not linked

      await Promise.all(
        [org1, org2, org3].map((org) => insertReadable(repository, org))
      )

      const result = await repository.findByLinkedDefraOrgId(defraOrgId2)

      expect(result).toMatchObject({
        id: org2.id,
        linkedDefraOrganisation: {
          orgId: defraOrgId2
        }
      })
    })

    it('eventually returns organisation after linkedDefraOrganisation is added', async () => {
      const org = buildOrganisation()
      await insertReadable(repository, org)

      const defraOrgId = crypto.randomUUID()
      const orgAfterInsert = await repository.findById(org.id)
      const linkedDefraOrganisation = buildLinkedDefraOrg(
        defraOrgId,
        'Newly Linked Org'
      )
      await repository.replace(
        org.id,
        orgAfterInsert.version,
        prepareOrgUpdate(orgAfterInsert, { linkedDefraOrganisation })
      )

      // Wait for eventual consistency - in production, replicas may lag behind primary
      // Retry up to 10 times with 50ms delay (500ms total max wait)
      let result
      for (let i = 0; i < 10; i++) {
        result = await repository.findByLinkedDefraOrgId(defraOrgId)
        if (result) {
          break
        }
        await new Promise((resolve) => setTimeout(resolve, 50))
      }

      expect(result).toMatchObject({
        id: org.id,
        linkedDefraOrganisation: {
          orgId: defraOrgId
        }
      })
    })
  })
}
