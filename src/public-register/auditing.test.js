import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createInMemorySystemLogsRepository } from '#system-logs/test-support.js'
import { logger } from '#common/helpers/logging/logger.js'
import { toYear } from '#common/helpers/dates/year.js'
import { createLaggingStores } from '#common/helpers/lagging-store.js'

const mockAudit = vi.fn()

vi.mock('@defra/cdp-auditing', () => ({
  audit: (...args) => mockAudit(...args)
}))

const { auditPublicRegisterGenerate } = await import('./auditing.js')

describe('auditPublicRegisterGenerate', () => {
  const year = toYear(2025)
  const url = 'https://example.com/public-register.csv'
  const generatedAt = '2025-12-22T10:00:00.000Z'
  const expiresAt = '2025-12-22T11:00:00.000Z'
  const userId = 'user-abc'
  const userEmail = 'test@example.gov.uk'
  const userScope = ['service_maintainer']

  let systemLogsRepository
  /** @type {import('#common/helpers/lagging-store.js').LaggingStores} */
  let laggingStores

  const createMockRequest = () =>
    /** @type {import('#common/hapi-types.js').HapiRequest & { systemLogsRepository: import('#system-logs/index.js').SystemLogsRepository }} */ ({
      auth: {
        credentials: {
          id: userId,
          email: userEmail,
          scope: userScope
        }
      },
      systemLogsRepository
    })

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2025-12-22T10:00:00.000Z'))
    laggingStores = createLaggingStores()
    systemLogsRepository =
      createInMemorySystemLogsRepository(laggingStores)(logger)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.clearAllMocks()
  })

  const findStoredLog = async () => {
    const { systemLogs } = await systemLogsRepository.find({ limit: 10 })
    return systemLogs[0]
  }

  it('sends audit event to CDP auditing with correct payload', async () => {
    const request = createMockRequest()

    await auditPublicRegisterGenerate(request, {
      year,
      url,
      generatedAt,
      expiresAt
    })

    expect(mockAudit).toHaveBeenCalledWith({
      event: {
        category: 'public-register',
        subCategory: 'download',
        action: 'generate'
      },
      context: {
        year,
        url,
        generatedAt,
        expiresAt
      },
      user: {
        id: userId,
        email: userEmail,
        scope: userScope
      }
    })
  })

  it('records system log with correct structure', async () => {
    const request = createMockRequest()

    await auditPublicRegisterGenerate(request, {
      year,
      url,
      generatedAt,
      expiresAt
    })

    await laggingStores.settled()
    const storedLog = await findStoredLog()
    expect(storedLog).toEqual({
      createdAt: new Date('2025-12-22T10:00:00.000Z'),
      createdBy: {
        id: userId,
        email: userEmail,
        scope: userScope
      },
      event: {
        category: 'public-register',
        subCategory: 'download',
        action: 'generate'
      },
      context: {
        year,
        url,
        generatedAt,
        expiresAt
      }
    })
  })
})
