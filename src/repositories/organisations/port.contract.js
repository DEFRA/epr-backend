import { testAccreditationLinkValidation } from './contract/accreditation-link.contract.js'
import { testFindBehaviour } from './contract/find.contract.js'
import { testFindByOrganisationNumbersBehaviour } from './contract/find-by-organisation-numbers.contract.js'
import { testFindByOrganisationNumberBehaviour } from './contract/find-by-organisation-number.contract.js'
import { testFindHighestOrganisationNumberBehaviour } from './contract/find-highest-organisation-number.contract.js'
import { testDeleteByOrganisationNumberBehaviour } from './contract/delete-by-organisation-number.contract.js'
import { testFindAllIdsBehaviour } from './contract/find-all-ids.contract.js'
import { testFindAllLinkedBehaviour } from './contract/find-all-linked.contract.js'
import { testFindByLinkedDefraOrgIdBehaviour } from './contract/find-by-linked-defra-org-id.contract.js'
import { testInsertBehaviour } from './contract/insert.contract.js'
import { testReplaceBehaviour } from './contract/replace.contract.js'
import { testLinkDefraOrganisationBehaviour } from './contract/link-defra-organisation.contract.js'
import { testReplaceUsersBehaviour } from './contract/replace-users.contract.js'
import { testDataIsolationBehaviour } from './contract/data-isolation.contract.js'
import { testFindRegistrationByIdBehaviour } from './contract/find-registration-by-id.contract.js'
import { testRegAccApprovalValidation } from './contract/reg-acc-approval.contract.js'
import { testOrgStatusTransitionBehaviour } from './contract/org-status.contract.js'
import { testRegAccStatusTransitionBehaviour } from './contract/reg-acc-status-transition.contract.js'
import { testAccreditationNumberUniquenessBehaviour } from './contract/accreditation-number-uniqueness.contract.js'
import { testRegistrationNumberUniquenessBehaviour } from './contract/registration-number-uniqueness.contract.js'
import {
  createOrganisationBuilders,
  prepareOrgUpdate
} from './contract/test-data.js'
import { testWriteReadableAtItsVersion } from '#common/helpers/polling/write-readable-at-its-version.contract.js'
import { seedOrganisations } from './contract/seed-organisations.js'

/** @import { TestAPI } from 'vitest' */
/** @import { OrganisationBuilders } from './contract/test-data.js' */
/** @import { OrganisationsRepositoryFactory } from './port.js' */

/**
 * @template {{ settled: () => Promise<void> }} R
 * @param {TestAPI<{
 *   organisationsRepository: OrganisationsRepositoryFactory,
 *   laggingStores: R
 * }>} repositoryFactory
 */
export const testOrganisationsRepositoryContract = (repositoryFactory) => {
  const it = repositoryFactory.extend({
    organisationBuilders: async (
      // eslint-disable-next-line no-empty-pattern
      /** @type {object} */ {},
      /** @type {(builders: OrganisationBuilders) => Promise<void>} */ use
    ) => {
      await use(createOrganisationBuilders())
    }
  })

  testInsertBehaviour(it)
  testReplaceBehaviour(it)
  testLinkDefraOrganisationBehaviour(it)
  testReplaceUsersBehaviour(it)
  testFindBehaviour(it)
  testFindByOrganisationNumbersBehaviour(it)
  testFindByOrganisationNumberBehaviour(it)
  testFindHighestOrganisationNumberBehaviour(it)
  testDeleteByOrganisationNumberBehaviour(it)
  testFindAllIdsBehaviour(it)
  testFindAllLinkedBehaviour(it)
  testFindByLinkedDefraOrgIdBehaviour(it)
  testFindRegistrationByIdBehaviour(it)
  testDataIsolationBehaviour(it)
  testRegAccApprovalValidation(it)
  testAccreditationLinkValidation(it)
  testOrgStatusTransitionBehaviour(it)
  testRegAccStatusTransitionBehaviour(it)
  testAccreditationNumberUniquenessBehaviour(it)
  testRegistrationNumberUniquenessBehaviour(it)
  testWriteReadableAtItsVersion(
    it,
    async ({ organisationsRepository, organisationBuilders }, use) => {
      const repository = organisationsRepository()
      const organisation = organisationBuilders.buildOrganisation()
      const [stored] = await seedOrganisations(repository, organisation)

      const written = await repository.replace(
        organisation.id,
        stored.version,
        prepareOrgUpdate(stored, { wasteProcessingTypes: ['exporter'] })
      )
      await use({
        written,
        readAt: (minimumVersion) =>
          repository.findById(organisation.id, minimumVersion)
      })
    }
  )
}
