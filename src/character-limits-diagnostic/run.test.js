import { buildLedgerId } from '#waste-balances/test-support.js'
import { partialMock } from '#test/type-helpers.js'
import {
  createRepositories,
  exportedLoad,
  submit
} from '#character-limits-diagnostic/character-limits-test-helpers.js'

import { runCharacterLimitsDiagnostic } from './run.js'

/** @import { Lock } from 'mongo-locks' */
/** @import { StartedServer } from '#common/hapi-types.js' */
/** @import { Repositories } from '#character-limits-diagnostic/character-limits-test-helpers.js' */

describe('runCharacterLimitsDiagnostic', () => {
  /** @type {StartedServer} */
  let server
  /** @type {Lock} */
  let lock
  /** @type {Repositories} */
  let repositories

  beforeEach(() => {
    repositories = createRepositories()
    lock = partialMock({ free: vi.fn().mockResolvedValue(true) })
    server = partialMock({
      app: partialMock(repositories),
      locker: partialMock({ lock: vi.fn().mockResolvedValue(lock) }),
      logger: partialMock({ info: vi.fn(), error: vi.fn() })
    })
  })

  const ledgerId = buildLedgerId()

  const submitLongReference = () =>
    submit(repositories, ledgerId, {
      number: 1,
      summaryLogId: 'log-1',
      rows: [exportedLoad('row-1', { YOUR_REFERENCE: 'R'.repeat(25) })]
    })

  it('acquires a lock scoped to the diagnostic and releases it afterwards', async () => {
    await runCharacterLimitsDiagnostic(server)

    expect(server.locker.lock).toHaveBeenCalledWith(
      'character-limits-diagnostic'
    )
    expect(lock.free).toHaveBeenCalled()
  })

  it('skips the run when the lock is held by another instance', async () => {
    vi.mocked(server.locker.lock).mockResolvedValue(null)

    await runCharacterLimitsDiagnostic(server)

    expect(server.logger.info).toHaveBeenCalledExactlyOnceWith({
      message: 'Unable to obtain lock, skipping character limits diagnostic'
    })
  })

  it('logs one line per column over its 2027 limit, then the summary', async () => {
    await submitLongReference()

    await runCharacterLimitsDiagnostic(server)

    expect(vi.mocked(server.logger.info).mock.calls).toStrictEqual([
      [
        {
          message: `2026 value over 2027 character limit: organisationNumber=${ledgerId.organisationNumber} testOrganisation=false registrationNumber=REG-1 accreditationNumber=ACC-1 processingType=EXPORTER table=RECEIVED_LOADS_FOR_EXPORT field=YOUR_REFERENCE limit=20 longest=25 rows=1`
        }
      ],
      [
        {
          message:
            'Character limits diagnostic: year=2026 ledgers=1 rows=1 columnsOverLimit=1 excludingTestOrganisations=true'
        }
      ]
    ])
  })

  it('logs only the summary when no value is over its limit', async () => {
    await runCharacterLimitsDiagnostic(server)

    expect(server.logger.info).toHaveBeenCalledExactlyOnceWith({
      message:
        'Character limits diagnostic: year=2026 ledgers=0 rows=0 columnsOverLimit=0 excludingTestOrganisations=true'
    })
  })

  it('releases the lock and logs an error when reading the ledger fails', async () => {
    const error = new Error('mongo unavailable')
    vi.spyOn(
      repositories.ledgerRepository,
      'findLatestSubmittedSummaryLogPerLedger'
    ).mockRejectedValue(error)

    await runCharacterLimitsDiagnostic(server)

    expect(server.logger.error).toHaveBeenCalledWith({
      err: error,
      message: 'Failed to run character limits diagnostic'
    })
    expect(lock.free).toHaveBeenCalled()
  })

  it('tolerates the locker itself throwing', async () => {
    const error = new Error('locker unavailable')
    vi.mocked(server.locker.lock).mockRejectedValue(error)

    await runCharacterLimitsDiagnostic(server)

    expect(server.logger.error).toHaveBeenCalledWith({
      err: error,
      message: 'Failed to run character limits diagnostic'
    })
  })
})
