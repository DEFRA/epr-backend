import { it as base } from 'vitest'

import { invalidArg } from '#test/type-helpers.js'
import { createInMemoryOverseasSiteInvestigationFlagsRepository } from './inmemory.js'
import { testOverseasSiteInvestigationFlagsRepositoryContract } from './port.contract.js'

/** @import { OverseasSiteInvestigationFlagsRepository } from './port.js' */
/** @import { TestAPI } from 'vitest' */

const it =
  /** @type {TestAPI<{ overseasSiteInvestigationFlagsRepository: () => OverseasSiteInvestigationFlagsRepository }>} */ (
    base.extend({
      // eslint-disable-next-line no-empty-pattern
      overseasSiteInvestigationFlagsRepository: async ({}, use) => {
        const createRepository =
          createInMemoryOverseasSiteInvestigationFlagsRepository()
        await use(() => createRepository(invalidArg(null)))
      }
    })
  )

describe('In-memory overseas site investigation flags repository', () => {
  testOverseasSiteInvestigationFlagsRepositoryContract(it)
})
