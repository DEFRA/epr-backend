import { utcYearOf } from '#common/helpers/dates/year.js'
import { add, toNumber } from '#common/helpers/decimal-utils.js'
import {
  toAccreditationNumber,
  toRegistrationNumber
} from '#domain/organisations/numbers.js'
import {
  accreditationsByYear,
  approvedStatusFrom,
  buildReadAccreditation,
  buildReadApprovedOrganisation,
  createInMemoryOrganisationReadRepository,
  nextReadOrganisationNumber
} from '#organisation-read-model/test-support.js'
import {
  buildAwaitingAcceptancePrn,
  buildAwaitingAuthorisationPrn,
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

import { findDecemberPartTonnes } from './find-december-part-tonnes.js'

/** @import { Organisation, ReprocessorAccreditation, ReprocessorRegistration } from '#organisation-read-model/index.js' */

const YEAR_2026 = utcYearOf('2026-01-01')

describe('findDecemberPartTonnes', () => {
  /** @type {Organisation[]} */
  let organisations
  /** @type {ReturnType<ReturnType<typeof createInMemoryLedgerRepository>>} */
  let ledgerRepository
  /** @type {ReturnType<ReturnType<typeof createInMemoryPackagingRecyclingNotesRepository>>} */
  let packagingRecyclingNotesRepository
  /** @type {ReturnType<typeof createLaggingStores>} */
  let laggingStores

  beforeEach(() => {
    organisations = []
    laggingStores = createLaggingStores()
    ledgerRepository = createInMemoryLedgerRepository([], laggingStores)()
    packagingRecyclingNotesRepository =
      createInMemoryPackagingRecyclingNotesRepository(
        [],
        [],
        laggingStores
      )(createMockLogger())
  })

  const find = () =>
    findDecemberPartTonnes({
      organisationReadRepository:
        createInMemoryOrganisationReadRepository(organisations)(),
      ledgerRepository,
      packagingRecyclingNotesRepository
    })

  const NO_PRN_TONNAGE = {
    awaitingAuthorisationTonnage: 0,
    awaitingAcceptanceTonnage: 0,
    awaitingCancellationTonnage: 0,
    acceptedTonnage: 0,
    cancelledTonnage: 0
  }

  /** @param {Organisation['organisationNumber']} organisationNumber */
  const numbersOf = (organisationNumber) => ({
    organisationNumber,
    registrationNumber: toRegistrationNumber(`REG${organisationNumber}`),
    accreditationNumber: toAccreditationNumber(`ACC${organisationNumber}`)
  })

  /**
   * @param {{
   *   nonDecember: number,
   *   december?: number,
   *   material?: ReprocessorRegistration['material'],
   *   status?: ReprocessorAccreditation['status']['current']
   * }} balances
   */
  const accreditationWith = async ({
    nonDecember,
    december,
    material,
    status
  }) => {
    const organisationNumber = nextReadOrganisationNumber()
    const organisation = buildReadApprovedOrganisation({
      organisationNumber,
      overrides: {
        ...(material && { material }),
        ...(status && {
          accreditations: accreditationsByYear(
            buildReadAccreditation({
              accreditationNumber: toAccreditationNumber(
                `ACC${organisationNumber}`
              ),
              year: YEAR_2026,
              status: { ...approvedStatusFrom('2026-01-01'), current: status }
            })
          )
        })
      }
    })
    organisations.push(organisation)
    const availableAmount = toNumber(add(nonDecember, december ?? 0))
    await ledgerRepository.appendEvents([
      buildLedgerEvent({
        ...numbersOf(organisationNumber),
        year: YEAR_2026,
        closingBalance: {
          amount: availableAmount,
          availableAmount,
          ...(december !== undefined && {
            decemberAmount: december,
            decemberAvailableAmount: december
          })
        }
      })
    ])
    await laggingStores.settled()
    return organisation
  }

  it('counts an accreditation whose part-tonnes make a whole tonne between them', async () => {
    const organisation = await accreditationWith({
      nonDecember: 10.6,
      december: 30.5
    })

    const { accreditations } = await find()

    expect(accreditations).toStrictEqual([
      {
        organisationNumber: organisation.organisationNumber,
        registrationNumber: `REG${organisation.organisationNumber}`,
        accreditationNumber: `ACC${organisation.organisationNumber}`,
        accreditationStatus: 'approved',
        material: 'glass_re_melt',
        wasteProcessingType: 'reprocessor',
        nonDecemberAvailable: 10.6,
        decemberAvailable: 30.5,
        affected: true,
        ...NO_PRN_TONNAGE
      }
    ])
  })

  it("reports the accreditation's 2026 PRN tonnage by status", async () => {
    const { organisationNumber } = await accreditationWith({
      nonDecember: 0.6,
      december: 0.5
    })
    const numbers = numbersOf(organisationNumber)
    await seedPrns(
      packagingRecyclingNotesRepository,
      laggingStores,
      buildAwaitingAcceptancePrn(
        underAccreditation({ ...numbers, year: YEAR_2026 }, { tonnage: 20 })
      ),
      buildAwaitingAuthorisationPrn(
        underAccreditation({ ...numbers, year: YEAR_2026 }, { tonnage: 5 })
      ),
      buildAwaitingAcceptancePrn(
        underAccreditation(
          { ...numbers, year: utcYearOf('2027-01-01') },
          { tonnage: 99 }
        )
      )
    )

    const { accreditations } = await find()

    expect(accreditations).toMatchObject([
      {
        ...NO_PRN_TONNAGE,
        awaitingAuthorisationTonnage: 5,
        awaitingAcceptanceTonnage: 20
      }
    ])
  })

  it("reports the accreditation's current status", async () => {
    await accreditationWith({
      nonDecember: 0.6,
      december: 0.5,
      status: 'cancelled'
    })

    const { accreditations } = await find()

    expect(accreditations).toMatchObject([
      { accreditationStatus: 'cancelled', affected: true }
    ])
  })

  it('reports the year it read', async () => {
    const { year } = await find()

    expect(year).toBe(YEAR_2026)
  })

  it('does not count part-tonnes that fall short of a whole tonne', async () => {
    await accreditationWith({ nonDecember: 0.3, december: 0.5 })

    const { accreditations } = await find()

    expect(accreditations).toMatchObject([{ affected: false }])
  })

  it('counts part-tonnes that make exactly one tonne', async () => {
    await accreditationWith({ nonDecember: 0.29, december: 0.71 })

    const { accreditations } = await find()

    expect(accreditations).toMatchObject([{ affected: true }])
  })

  it('does not count a negative non-December balance', async () => {
    await accreditationWith({ nonDecember: -0.2, december: 0.7 })

    const { accreditations } = await find()

    expect(accreditations).toMatchObject([{ affected: false }])
  })

  it('leaves out an accreditation without a December balance', async () => {
    await accreditationWith({ nonDecember: 0.6 })
    await accreditationWith({ nonDecember: 0.6, december: 0 })

    const { accreditations, materials } = await find()

    expect(accreditations).toStrictEqual([])
    expect(materials).toStrictEqual([])
  })

  it('leaves out an accreditation with no ledger events', async () => {
    organisations.push(buildReadApprovedOrganisation())

    const { accreditations } = await find()

    expect(accreditations).toStrictEqual([])
  })

  it('totals accreditations with December tonnage available and those affected by material', async () => {
    await accreditationWith({ nonDecember: 0.6, december: 0.5 })
    await accreditationWith({ nonDecember: 0.1, december: 0.5 })
    await accreditationWith({
      nonDecember: 2.9,
      december: 1.1,
      material: 'paper'
    })

    const { materials } = await find()

    expect(materials).toStrictEqual([
      { material: 'glass_re_melt', withDecemberAvailable: 2, affected: 1 },
      { material: 'paper', withDecemberAvailable: 1, affected: 1 }
    ])
  })
})
