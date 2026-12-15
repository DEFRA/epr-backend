import { toSummaryLogFileId } from '#domain/summary-logs/ids.js'
import { PROCESSING_TYPES } from '#domain/summary-logs/meta-fields.js'
import { WASTE_BALANCE_OUTCOME } from '#waste-balances/domain/waste-balance-classification.js'
import {
  buildLedgerEvent,
  buildLedgerId,
  createInMemoryLedgerRepository
} from '#waste-balances/test-support.js'
import { WASTE_RECORD_TYPE } from '#waste-records/index.js'
import { createInMemorySummaryLogRowStatesRepository } from '#waste-records/test-support.js'
import { partialMock } from '#test/type-helpers.js'

import { runCharacterLimitsDiagnostic } from './run.js'

/** @import { Lock } from 'mongo-locks' */
/** @import { StartedServer } from '#common/hapi-types.js' */

describe('runCharacterLimitsDiagnostic', () => {
  /** @type {StartedServer} */
  let server
  /** @type {Lock} */
  let lock
  /** @type {ReturnType<ReturnType<typeof createInMemoryLedgerRepository>>} */
  let ledgerRepository
  /** @type {ReturnType<ReturnType<typeof createInMemorySummaryLogRowStatesRepository>>} */
  let summaryLogRowStatesRepository

  beforeEach(() => {
    ledgerRepository = createInMemoryLedgerRepository()()
    summaryLogRowStatesRepository =
      createInMemorySummaryLogRowStatesRepository()()
    lock = partialMock({ free: vi.fn().mockResolvedValue(true) })
    server = partialMock({
      app: partialMock({ ledgerRepository, summaryLogRowStatesRepository }),
      locker: partialMock({ lock: vi.fn().mockResolvedValue(lock) }),
      logger: partialMock({ info: vi.fn(), error: vi.fn() })
    })
  })

  const ledgerId = buildLedgerId()

  const submitLongReference = async () => {
    await summaryLogRowStatesRepository.upsertSummaryLogRowStates(
      ledgerId,
      [
        partialMock({
          rowId: 'row-1',
          wasteRecordType: WASTE_RECORD_TYPE.EXPORTED,
          processingType: PROCESSING_TYPES.EXPORTER,
          data: { YOUR_REFERENCE: 'R'.repeat(25) },
          classification: {
            outcome: WASTE_BALANCE_OUTCOME.EXCLUDED,
            reasons: [],
            transactionAmount: 0
          }
        })
      ],
      toSummaryLogFileId('log-1')
    )
    await ledgerRepository.appendEvents([
      partialMock(
        buildLedgerEvent({
          ...ledgerId,
          payload: { summaryLogId: toSummaryLogFileId('log-1'), creditTotal: 0 }
        })
      )
    ])
  }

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
      ledgerRepository,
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
