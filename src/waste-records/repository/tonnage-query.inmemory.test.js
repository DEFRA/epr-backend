import { describe, it as baseIt } from 'vitest'

import { createInMemorySummaryLogRowStatesRepository } from './inmemory.js'
import { testTonnageQueryContract } from './tonnage-query.contract.js'
import { createInMemoryTonnageQuery } from './tonnage-query.inmemory.js'

const it = baseIt
  .extend('summaryLogRowStatesRepository', () =>
    createInMemorySummaryLogRowStatesRepository()
  )
  .extend(
    'tonnageQuery',
    ({ summaryLogRowStatesRepository }) =>
      () =>
        createInMemoryTonnageQuery(summaryLogRowStatesRepository())
  )

describe('tonnage query - in-memory implementation', () => {
  testTonnageQueryContract(it)
})
