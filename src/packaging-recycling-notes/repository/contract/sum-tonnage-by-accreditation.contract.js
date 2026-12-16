import { PRN_STATUS } from '#packaging-recycling-notes/domain/model.js'
import { beforeEach, describe, expect } from 'vitest'
import { toYear } from '#common/helpers/dates/year.js'
import {
  PRN_YEAR,
  buildAccreditationKeys,
  buildAwaitingAcceptancePrn,
  buildCancelledPrn,
  buildDeletedPrn,
  buildDraftPrn,
  underAccreditation
} from './test-data.js'
import { seedPrns } from './seed-prns.js'

/** @import { AccreditationNumbers, AccreditationTonnage, PackagingRecyclingNotesRepository as PrnRepository } from '../port.js' */
/** @import { Year } from '#common/helpers/dates/year.js' */

const EXCLUDE_DELETED = { excludeStatuses: [PRN_STATUS.DELETED] }

/**
 * The Mongo test database is shared across the tests in a file, so a test
 * reads back only the accreditations it created.
 *
 * @param {AccreditationTonnage[]} totals
 * @param {AccreditationNumbers} numbers
 * @param {Year} [year]
 */
const totalFor = (totals, numbers, year = PRN_YEAR) =>
  totals.find(
    (total) =>
      total.numbers.organisationNumber === numbers.organisationNumber &&
      total.numbers.registrationNumber === numbers.registrationNumber &&
      total.numbers.accreditationNumber === numbers.accreditationNumber &&
      total.numbers.year === year
  )

export const testSumTonnageByAccreditationBehaviour = (it) => {
  describe('sumTonnageByAccreditation', () => {
    /** @type {PrnRepository} */
    let repository
    /** @type {{ settled: () => Promise<void> }} */
    let laggingStores

    beforeEach(
      async (
        /** @type {{ prnRepository: PrnRepository, laggingStores: { settled: () => Promise<void> } }} */ {
          prnRepository,
          laggingStores: testLaggingStores
        }
      ) => {
        repository = prnRepository
        laggingStores = testLaggingStores
      }
    )

    it('totals an accreditation’s tonnage by current status', async () => {
      const accreditation = buildAccreditationKeys()
      await seedPrns(
        repository,
        laggingStores,
        buildDraftPrn(underAccreditation(accreditation, { tonnage: 10 })),
        buildAwaitingAcceptancePrn(
          underAccreditation(accreditation, { tonnage: 20 })
        ),
        buildAwaitingAcceptancePrn(
          underAccreditation(accreditation, { tonnage: 30 })
        ),
        buildCancelledPrn(underAccreditation(accreditation, { tonnage: 40 }))
      )

      const totals = await repository.sumTonnageByAccreditation(EXCLUDE_DELETED)

      expect(totalFor(totals, accreditation)).toStrictEqual({
        numbers: {
          organisationNumber: accreditation.organisationNumber,
          registrationNumber: accreditation.registrationNumber,
          accreditationNumber: accreditation.accreditationNumber,
          year: PRN_YEAR
        },
        tonnageByStatus: {
          [PRN_STATUS.DRAFT]: 10,
          [PRN_STATUS.AWAITING_ACCEPTANCE]: 50,
          [PRN_STATUS.CANCELLED]: 40
        }
      })
    })

    it('leaves out PRNs in an excluded status', async () => {
      const accreditation = buildAccreditationKeys()
      await seedPrns(
        repository,
        laggingStores,
        buildDraftPrn(underAccreditation(accreditation, { tonnage: 10 })),
        buildDeletedPrn(underAccreditation(accreditation, { tonnage: 99 }))
      )

      const totals = await repository.sumTonnageByAccreditation(EXCLUDE_DELETED)

      expect(totalFor(totals, accreditation)?.tonnageByStatus).toStrictEqual({
        [PRN_STATUS.DRAFT]: 10
      })
    })

    it('omits an accreditation whose PRNs are all excluded', async () => {
      const accreditation = buildAccreditationKeys()
      await seedPrns(
        repository,
        laggingStores,
        buildDeletedPrn(underAccreditation(accreditation, { tonnage: 99 }))
      )

      const totals = await repository.sumTonnageByAccreditation(EXCLUDE_DELETED)

      expect(totalFor(totals, accreditation)).toBeUndefined()
    })

    it('keeps accreditations apart', async () => {
      const first = buildAccreditationKeys()
      const second = buildAccreditationKeys()
      await seedPrns(
        repository,
        laggingStores,
        buildDraftPrn(underAccreditation(first, { tonnage: 10 })),
        buildDraftPrn(underAccreditation(second, { tonnage: 20 }))
      )

      const totals = await repository.sumTonnageByAccreditation(EXCLUDE_DELETED)

      expect(totalFor(totals, first)?.tonnageByStatus).toStrictEqual({
        [PRN_STATUS.DRAFT]: 10
      })
      expect(totalFor(totals, second)?.tonnageByStatus).toStrictEqual({
        [PRN_STATUS.DRAFT]: 20
      })
    })

    it('names the year of the accreditation the PRNs were raised under', async () => {
      const accreditation = buildAccreditationKeys()
      const nextYear = toYear(PRN_YEAR + 1)
      await seedPrns(
        repository,
        laggingStores,
        buildDraftPrn(
          underAccreditation(
            { ...accreditation, year: nextYear },
            { tonnage: 20 }
          )
        )
      )

      const totals = await repository.sumTonnageByAccreditation(EXCLUDE_DELETED)

      expect(
        totalFor(totals, accreditation, nextYear)?.tonnageByStatus
      ).toStrictEqual({
        [PRN_STATUS.DRAFT]: 20
      })
    })

    it('keys on numbers, not on the names a PRN snapshots', async () => {
      const accreditation = buildAccreditationKeys()
      await seedPrns(
        repository,
        laggingStores,
        buildDraftPrn(
          underAccreditation(accreditation, {
            organisation: {
              organisationNumber: accreditation.organisationNumber,
              name: 'Name when raised'
            },
            tonnage: 10
          })
        ),
        buildDraftPrn(
          underAccreditation(accreditation, {
            organisation: {
              organisationNumber: accreditation.organisationNumber,
              name: 'Name after a rename'
            },
            tonnage: 20
          })
        )
      )

      const totals = await repository.sumTonnageByAccreditation(EXCLUDE_DELETED)

      expect(totalFor(totals, accreditation)?.tonnageByStatus).toStrictEqual({
        [PRN_STATUS.DRAFT]: 30
      })
    })
  })
}
