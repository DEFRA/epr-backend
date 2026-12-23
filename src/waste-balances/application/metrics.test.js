import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest'
import { StorageResolution, Unit } from 'aws-embedded-metrics'
import { config } from '#root/config.js'

/** @import { MetricsLogger } from 'aws-embedded-metrics' */

const mockPutMetric = vi.fn()
const mockPutDimensions = vi.fn()
const mockFlush = vi.fn()

vi.mock(import('aws-embedded-metrics'), async (importOriginal) => {
  const original = await importOriginal()

  return {
    ...original,
    createMetricsLogger: () =>
      /** @type {MetricsLogger} */ (
        /** @type {unknown} */ ({
          putMetric: mockPutMetric,
          putDimensions: mockPutDimensions,
          flush: mockFlush
        })
      )
  }
})

const { recordWasteBalanceTransferred } = await import('./metrics.js')

describe('recordWasteBalanceTransferred', () => {
  beforeEach(() => {
    config.set('isMetricsEnabled', true)
    mockFlush.mockResolvedValue(undefined)
  })

  afterEach(() => {
    config.reset('isMetricsEnabled')
    vi.clearAllMocks()
  })

  it('records the tonnage transferred, so its count is the transfers and its sum the tonnage', async () => {
    await recordWasteBalanceTransferred(0.25)

    expect(mockPutDimensions).toHaveBeenCalledWith({})
    expect(mockPutMetric).toHaveBeenCalledWith(
      'wasteBalance.transferredTonnage',
      0.25,
      Unit.Count,
      StorageResolution.Standard
    )
  })
})
