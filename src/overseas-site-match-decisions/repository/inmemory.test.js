import { describe, it as base } from 'vitest'

import { invalidArg } from '#test/type-helpers.js'
import { createInMemoryOverseasSiteMatchDecisionsRepository } from './inmemory.js'
import { testOverseasSiteMatchDecisionsRepositoryContract } from './port.contract.js'

/** @import { OverseasSiteMatchDecisionsRepository } from './port.js' */
/** @import { TestAPI } from 'vitest' */

const it =
  /** @type {TestAPI<{ overseasSiteMatchDecisionsRepository: () => OverseasSiteMatchDecisionsRepository }>} */ (
    base.extend({
      // eslint-disable-next-line no-empty-pattern
      overseasSiteMatchDecisionsRepository: async ({}, use) => {
        const createRepository =
          createInMemoryOverseasSiteMatchDecisionsRepository()
        await use(() => createRepository(invalidArg(null)))
      }
    })
  )

describe('In-memory overseas site match decisions repository', () => {
  testOverseasSiteMatchDecisionsRepositoryContract(it)
})
