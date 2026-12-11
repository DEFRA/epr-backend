import { describe, it as base } from 'vitest'

import { invalidArg } from '#test/type-helpers.js'
import { createInMemoryOrsIdCorrectionsRepository } from './inmemory.js'
import { testOrsIdCorrectionsRepositoryContract } from './port.contract.js'

/** @import { OrsIdCorrectionsRepository } from './port.js' */
/** @import { TestAPI } from 'vitest' */

const it =
  /** @type {TestAPI<{ orsIdCorrectionsRepository: () => OrsIdCorrectionsRepository }>} */ (
    base.extend({
      // eslint-disable-next-line no-empty-pattern
      orsIdCorrectionsRepository: async ({}, use) => {
        const createRepository = createInMemoryOrsIdCorrectionsRepository()
        await use(() => createRepository(invalidArg(null)))
      }
    })
  )

describe('In-memory ORS ID corrections repository', () => {
  testOrsIdCorrectionsRepositoryContract(it)
})
