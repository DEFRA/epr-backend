import { describe, it as base } from 'vitest'

import { invalidArg } from '#test/type-helpers.js'
import { createInMemoryOverseasSiteDecisionsRepository } from './inmemory.js'
import { testOverseasSiteDecisionsRepositoryContract } from './port.contract.js'

/** @import { OverseasSiteDecisionsRepository } from './port.js' */
/** @import { TestAPI } from 'vitest' */

const it =
  /** @type {TestAPI<{ overseasSiteDecisionsRepository: () => OverseasSiteDecisionsRepository }>} */ (
    base.extend({
      // eslint-disable-next-line no-empty-pattern
      overseasSiteDecisionsRepository: async ({}, use) => {
        const createRepository = createInMemoryOverseasSiteDecisionsRepository()
        await use(() => createRepository(invalidArg(null)))
      }
    })
  )

describe('In-memory overseas site decisions repository', () => {
  testOverseasSiteDecisionsRepositoryContract(it)
})
