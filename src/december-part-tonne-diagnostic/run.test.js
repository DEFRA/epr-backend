import { utcYearOf } from '#common/helpers/dates/year.js'
import {
  toAccreditationNumber,
  toRegistrationNumber
} from '#domain/organisations/numbers.js'
import {
  buildReadApprovedOrganisation,
  createInMemoryOrganisationReadRepository
} from '#organisation-read-model/test-support.js'
import {
  buildAwaitingAcceptancePrn,
  createInMemoryPackagingRecyclingNotesRepository,
  seedPrns,
  underAccreditation
} from '#packaging-recycling-notes/test-support.js'
import { createLaggingStores } from '#common/helpers/lagging-store.js'
import { createMockLogger } from '#test/mock-logger.js'
import {
  buildLedgerEvent,
  createInMemoryLedgerRepository
} from '#waste-balances/test-support.js'
import { partialMock } from '#test/type-helpers.js'

import { runDecemberPartTonneDiagnostic } from './run.js'

/** @import { Lock } from 'mongo-locks' */
/** @import { StartedServer } from '#common/hapi-types.js' */

describe('runDecemberPartTonneDiagnostic', () => {
  /** @type {StartedServer} */
  let server
  /** @type {Lock} */
  let lock
  /** @type {ReturnType<ReturnType<typeof createInMemoryLedgerRepository>>} */
  let ledgerRepository
  /** @type {ReturnType<ReturnType<typeof createInMemoryPackagingRecyclingNotesRepository>>} */
  let packagingRecyclingNotesRepository
  /** @type {ReturnType<typeof createLaggingStores>} */
  let laggingStores

  const organisation = buildReadApprovedOrganisation()
  const { organisationNumber } = organisation
  const numbers = {
    organisationNumber,
    registrationNumber: toRegistrationNumber(`REG${organisationNumber}`),
    accreditationNumber: toAccreditationNumber(`ACC${organisationNumber}`),
    year: utcYearOf('2026-01-01')
  }

  const GENERATED_AT = '2026-12-17T12:00:00.000Z'

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(GENERATED_AT) })
    laggingStores = createLaggingStores()
    ledgerRepository = createInMemoryLedgerRepository([], laggingStores)()
    packagingRecyclingNotesRepository =
      createInMemoryPackagingRecyclingNotesRepository(
        [],
        [],
        laggingStores
      )(createMockLogger())
    lock = partialMock({ free: vi.fn().mockResolvedValue(true) })
    server = partialMock({
      app: partialMock({
        organisationReadRepository: createInMemoryOrganisationReadRepository([
          organisation
        ])(),
        ledgerRepository,
        packagingRecyclingNotesRepository
      }),
      locker: partialMock({ lock: vi.fn().mockResolvedValue(lock) }),
      logger: partialMock({ info: vi.fn(), error: vi.fn() })
    })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  const strandATonne = async () => {
    await ledgerRepository.appendEvents([
      buildLedgerEvent({
        ...numbers,
        closingBalance: {
          amount: 1.1,
          availableAmount: 1.1,
          decemberAmount: 0.5,
          decemberAvailableAmount: 0.5
        }
      })
    ])
    await laggingStores.settled()
  }

  it('acquires a lock scoped to the diagnostic and releases it afterwards', async () => {
    await runDecemberPartTonneDiagnostic(server)

    expect(server.locker.lock).toHaveBeenCalledWith(
      'december-part-tonne-diagnostic'
    )
    expect(lock.free).toHaveBeenCalled()
  })

  it('skips the run when the lock is held by another instance', async () => {
    vi.mocked(server.locker.lock).mockResolvedValue(null)

    await runDecemberPartTonneDiagnostic(server)

    expect(server.logger.info).toHaveBeenCalledExactlyOnceWith({
      message: 'Unable to obtain lock, skipping December part-tonne diagnostic'
    })
  })

  it('logs one line per accreditation with December tonnage available, then each material, then the summary', async () => {
    await strandATonne()
    await seedPrns(
      packagingRecyclingNotesRepository,
      laggingStores,
      buildAwaitingAcceptancePrn(underAccreditation(numbers, { tonnage: 3 }))
    )

    await runDecemberPartTonneDiagnostic(server)

    expect(vi.mocked(server.logger.info).mock.calls).toStrictEqual([
      [
        {
          message: `December part-tonnes: generatedAt=${GENERATED_AT} organisationNumber=${organisationNumber} registrationNumber=REG${organisationNumber} accreditationNumber=ACC${organisationNumber} accreditationStatus=approved material=glass_re_melt wasteProcessingType=reprocessor nonDecemberAvailable=0.6 decemberAvailable=0.5 affected=true awaitingAuthorisationTonnage=0 awaitingAcceptanceTonnage=3 awaitingCancellationTonnage=0 acceptedTonnage=0 cancelledTonnage=0`
        }
      ],
      [
        {
          message: `December part-tonnes by material: generatedAt=${GENERATED_AT} material=glass_re_melt withDecemberAvailable=1 affected=1 recoverableTonnes=1`
        }
      ],
      [
        {
          message: `December part-tonne diagnostic: generatedAt=${GENERATED_AT} year=2026 withDecemberAvailable=1 affected=1 recoverableTonnes=1`
        }
      ]
    ])
  })

  it('logs only the summary when no accreditation has December tonnage available', async () => {
    await runDecemberPartTonneDiagnostic(server)

    expect(server.logger.info).toHaveBeenCalledExactlyOnceWith({
      message: `December part-tonne diagnostic: generatedAt=${GENERATED_AT} year=2026 withDecemberAvailable=0 affected=0 recoverableTonnes=0`
    })
  })

  it('releases the lock and logs an error when reading the ledger fails', async () => {
    const error = new Error('mongo unavailable')
    vi.spyOn(ledgerRepository, 'findLatestInLedgers').mockRejectedValue(error)

    await runDecemberPartTonneDiagnostic(server)

    expect(server.logger.error).toHaveBeenCalledWith({
      err: error,
      message: 'Failed to run December part-tonne diagnostic'
    })
    expect(lock.free).toHaveBeenCalled()
  })

  it('tolerates the locker itself throwing', async () => {
    const error = new Error('locker unavailable')
    vi.mocked(server.locker.lock).mockRejectedValue(error)

    await runDecemberPartTonneDiagnostic(server)

    expect(server.logger.error).toHaveBeenCalledWith({
      err: error,
      message: 'Failed to run December part-tonne diagnostic'
    })
  })
})
