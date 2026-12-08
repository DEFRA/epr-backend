import crypto from 'node:crypto'
import { beforeEach, describe, expect } from 'vitest'
import { buildLinkedDefraOrg } from './test-data.js'
import { insertReadable } from './insert-readable.js'

/** @import { OrganisationBuilders } from './test-data.js' */

export const testFindAllLinkedBehaviour = (it) => {
  describe('findAllLinked', () => {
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

    it('returns empty array when no organisations exist', async () => {
      const result = await repository.findAllLinked()

      expect(result).toEqual([])
    })

    it('returns empty array when no organisations are linked', async () => {
      const org = buildOrganisation()
      await insertReadable(repository, org)

      const result = await repository.findAllLinked()

      expect(result).toEqual([])
    })

    it('returns only linked organisations with summary fields', async () => {
      const defraOrgId = crypto.randomUUID()
      const linkedDefraOrganisation = buildLinkedDefraOrg(
        defraOrgId,
        'Linked Org'
      )
      const linkedOrg = buildOrganisation({ linkedDefraOrganisation })
      const unlinkedOrg = buildOrganisation()

      await Promise.all(
        [linkedOrg, unlinkedOrg].map((org) => insertReadable(repository, org))
      )

      const result = await repository.findAllLinked()

      expect(result).toHaveLength(1)
      expect(result[0]).toEqual({
        id: linkedOrg.id,
        organisationNumber: linkedOrg.organisationNumber,
        companyDetails: { name: linkedOrg.companyDetails.name },
        status: 'created',
        linkedDefraOrganisation
      })
    })

    it('returns all linked organisations when multiple exist', async () => {
      const defraOrgId1 = crypto.randomUUID()
      const defraOrgId2 = crypto.randomUUID()

      const linkedOrg1 = buildOrganisation({
        linkedDefraOrganisation: buildLinkedDefraOrg(defraOrgId1, 'Org One')
      })
      const linkedOrg2 = buildOrganisation({
        linkedDefraOrganisation: buildLinkedDefraOrg(defraOrgId2, 'Org Two')
      })
      const unlinkedOrg = buildOrganisation()

      await Promise.all(
        [linkedOrg1, linkedOrg2, unlinkedOrg].map((org) =>
          insertReadable(repository, org)
        )
      )

      const result = await repository.findAllLinked()

      expect(result).toHaveLength(2)
      expect(result.map((o) => o.id)).toEqual(
        expect.arrayContaining([linkedOrg1.id, linkedOrg2.id])
      )
    })

    it('returns only linked orgs matching name filter', async () => {
      const acmeOrg = buildOrganisation({
        companyDetails: { name: 'Acme Ltd', registrationNumber: 'REG001' },
        linkedDefraOrganisation: buildLinkedDefraOrg(
          crypto.randomUUID(),
          'Defra One'
        )
      })
      const betaOrg = buildOrganisation({
        companyDetails: { name: 'Beta Corp', registrationNumber: 'REG002' },
        linkedDefraOrganisation: buildLinkedDefraOrg(
          crypto.randomUUID(),
          'Defra Two'
        )
      })

      await Promise.all(
        [acmeOrg, betaOrg].map((org) => insertReadable(repository, org))
      )

      const result = await repository.findAllLinked({ name: 'acme' })

      expect(result).toHaveLength(1)
      expect(result[0].id).toBe(acmeOrg.id)
    })

    it('name filter is case-insensitive', async () => {
      const org = buildOrganisation({
        companyDetails: { name: 'Acme Ltd', registrationNumber: 'REG001' },
        linkedDefraOrganisation: buildLinkedDefraOrg(
          crypto.randomUUID(),
          'Defra Org'
        )
      })
      await insertReadable(repository, org)

      const result = await repository.findAllLinked({ name: 'ACME' })

      expect(result).toHaveLength(1)
      expect(result[0].id).toBe(org.id)
    })

    it('name filter matches partial names', async () => {
      const org = buildOrganisation({
        companyDetails: { name: 'Acme Ltd', registrationNumber: 'REG001' },
        linkedDefraOrganisation: buildLinkedDefraOrg(
          crypto.randomUUID(),
          'Defra Org'
        )
      })
      await insertReadable(repository, org)

      const result = await repository.findAllLinked({ name: 'Acm' })

      expect(result).toHaveLength(1)
      expect(result[0].id).toBe(org.id)
    })

    it('returns empty when name filter matches nothing', async () => {
      const org = buildOrganisation({
        linkedDefraOrganisation: buildLinkedDefraOrg(
          crypto.randomUUID(),
          'Defra Org'
        )
      })
      await insertReadable(repository, org)

      const result = await repository.findAllLinked({ name: 'zzz' })

      expect(result).toEqual([])
    })

    it('returns all linked orgs when no filter provided', async () => {
      const org1 = buildOrganisation({
        companyDetails: { name: 'Acme Ltd', registrationNumber: 'REG001' },
        linkedDefraOrganisation: buildLinkedDefraOrg(
          crypto.randomUUID(),
          'Defra One'
        )
      })
      const org2 = buildOrganisation({
        companyDetails: { name: 'Beta Corp', registrationNumber: 'REG002' },
        linkedDefraOrganisation: buildLinkedDefraOrg(
          crypto.randomUUID(),
          'Defra Two'
        )
      })

      await Promise.all(
        [org1, org2].map((org) => insertReadable(repository, org))
      )

      const result = await repository.findAllLinked()

      expect(result).toHaveLength(2)
    })

    it('returns organisations with computed status field', async () => {
      const linkedOrg = buildOrganisation({
        linkedDefraOrganisation: buildLinkedDefraOrg(
          crypto.randomUUID(),
          'Test Org'
        )
      })
      await insertReadable(repository, linkedOrg)

      const result = await repository.findAllLinked()

      expect(result[0].status).toBe('created')
    })
  })
}
