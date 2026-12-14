import { describe } from 'vitest'
import { createInMemorySummaryLogExtractor } from './extractor-inmemory.js'
import { testSummaryLogExtractorContract } from '#summary-logs/domain/extractor/port.contract.js'

describe('InMemorySummaryLogExtractor', () => {
  testSummaryLogExtractorContract(createInMemorySummaryLogExtractor)
})
