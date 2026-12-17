import { describe, expect, it } from 'vitest'
import { createLaggingStores } from '#common/helpers/lagging-store.js'
import { PRN_STATUS } from '../domain/model.js'
import { getIssuedTonnage } from './get-issued-tonnage.js'
import { createInMemoryPackagingRecyclingNotesRepository } from '../repository/inmemory.js'
import {
  buildAccreditationKeys,
  buildPrn,
  underAccreditation
} from '../repository/contract/test-data.js'
import { createMockLogger } from '#test/mock-logger.js'
import { assertPresent } from '#test/type-helpers.js'

/**
 * @import { PackagingRecyclingNotesRepository } from '#packaging-recycling-notes/repository/port.js'
 * @import { PackagingRecyclingNote } from '#packaging-recycling-notes/domain/model.js'
 */

const PERIOD_START = '2025-01-01'
const PERIOD_END = '2025-12-31'
const IN_PERIOD = new Date('2025-06-15T12:00:00Z')
const ACTOR = { id: 'u', name: 'U' }

const ACCREDITATION = buildAccreditationKeys()

const defaultParams = {
  organisationNumber: ACCREDITATION.organisationNumber,
  registrationNumber: ACCREDITATION.registrationNumber,
  accreditationNumber: ACCREDITATION.accreditationNumber,
  startDate: PERIOD_START,
  endDate: PERIOD_END
}

function createRepo() {
  return createInMemoryPackagingRecyclingNotesRepository()(createMockLogger())
}

/**
 * A repository holding the PRNs `arrange` writes through it, each of which can
 * be read by the time it is returned.
 *
 * @param {(repo: PackagingRecyclingNotesRepository) => Promise<unknown>} arrange
 */
async function seededRepo(arrange) {
  const laggingStores = createLaggingStores()
  const repo = createInMemoryPackagingRecyclingNotesRepository(
    [],
    [],
    laggingStores
  )(createMockLogger())
  await arrange(repo)
  await laggingStores.settled()
  return repo
}

/**
 * Creates a draft PRN then transitions it to awaiting_acceptance,
 * populating the issued slot at the given timestamp.
 *
 * @param {PackagingRecyclingNotesRepository} repo
 * @param {{ tonnage: number, issuedAt?: Date }} options
 */
async function issuePrn(repo, { tonnage, issuedAt = IN_PERIOD }) {
  const draft = await repo.create(
    buildPrn(underAccreditation(ACCREDITATION, { tonnage }))
  )

  const issued = await repo.updateStatus({
    id: draft.id,
    version: draft.version,
    status: PRN_STATUS.AWAITING_ACCEPTANCE,
    updatedAt: issuedAt,
    updatedBy: ACTOR,
    operation: { slot: 'issued', at: issuedAt, by: ACTOR }
  })

  assertPresent(issued)
  return issued
}

/**
 * Transitions an issued PRN to accepted, populating the accepted slot.
 *
 * @param {PackagingRecyclingNotesRepository} repo
 * @param {PackagingRecyclingNote} issued
 * @param {{ acceptedAt?: Date }} options
 */
async function acceptPrn(
  repo,
  { id, version },
  { acceptedAt = IN_PERIOD } = {}
) {
  return repo.updateStatus({
    id,
    version,
    status: PRN_STATUS.ACCEPTED,
    updatedAt: acceptedAt,
    updatedBy: ACTOR,
    operation: { slot: 'accepted', at: acceptedAt, by: ACTOR }
  })
}

/**
 * Transitions an issued PRN to awaiting_cancellation.
 *
 * @param {PackagingRecyclingNotesRepository} repo
 * @param {PackagingRecyclingNote} issued
 */
async function requestCancelPrn(repo, { id, version }) {
  const awaitingCancellation = await repo.updateStatus({
    id,
    version,
    status: PRN_STATUS.AWAITING_CANCELLATION,
    updatedAt: IN_PERIOD,
    updatedBy: ACTOR
  })
  assertPresent(awaitingCancellation)
  return awaitingCancellation
}

/**
 * Transitions a PRN awaiting cancellation to cancelled, populating the
 * cancelled slot.
 *
 * @param {PackagingRecyclingNotesRepository} repo
 * @param {PackagingRecyclingNote} awaitingCancellation
 */
async function cancelPrn(repo, { id, version }) {
  return repo.updateStatus({
    id,
    version,
    status: PRN_STATUS.CANCELLED,
    updatedAt: IN_PERIOD,
    updatedBy: ACTOR,
    operation: { slot: 'cancelled', at: IN_PERIOD, by: ACTOR }
  })
}

describe('getIssuedTonnage', () => {
  it('returns null when there is no accreditation number', async () => {
    const result = await getIssuedTonnage(createRepo(), {
      ...defaultParams,
      accreditationNumber: null
    })

    expect(result).toBeNull()
  })

  it('returns issuedTonnage for qualifying PRNs', async () => {
    const repo = await seededRepo(async (repo) => {
      await issuePrn(repo, { tonnage: 30 })
      await acceptPrn(repo, await issuePrn(repo, { tonnage: 20 }))
    })

    const result = await getIssuedTonnage(repo, defaultParams)

    expect(result).toEqual({ issuedTonnage: 50 })
  })

  it('returns issuedTonnage of 0 when no PRNs found', async () => {
    const result = await getIssuedTonnage(createRepo(), defaultParams)

    expect(result).toEqual({ issuedTonnage: 0 })
  })

  it('excludes PRN with no qualifying slot timestamps in period', async () => {
    const repo = await seededRepo((repo) =>
      repo.create(buildPrn(underAccreditation(ACCREDITATION, { tonnage: 100 })))
    )

    const result = await getIssuedTonnage(repo, defaultParams)

    expect(result).toEqual({ issuedTonnage: 0 })
  })

  it('includes a PRN with issued.at exactly at end of day on endDate', async () => {
    const atEndOfDay = new Date('2025-12-31T23:59:59.999Z')
    const repo = await seededRepo((repo) =>
      issuePrn(repo, { tonnage: 10, issuedAt: atEndOfDay })
    )

    const result = await getIssuedTonnage(repo, defaultParams)

    expect(result).toEqual({ issuedTonnage: 10 })
  })

  it('includes accepted PRN whose accepted.at falls after endDate but issued.at is in period', async () => {
    const afterPeriod = new Date('2026-02-01T00:00:00Z')
    const repo = await seededRepo(async (repo) =>
      acceptPrn(repo, await issuePrn(repo, { tonnage: 40 }), {
        acceptedAt: afterPeriod
      })
    )

    const result = await getIssuedTonnage(repo, defaultParams)

    expect(result).toEqual({ issuedTonnage: 40 })
  })

  it('excludes cancelled and awaiting-cancellation PRNs, but keeps accepted and in-flight ones, all issued within the period', async () => {
    const repo = await seededRepo(async (repo) => {
      await issuePrn(repo, { tonnage: 30 })
      await acceptPrn(repo, await issuePrn(repo, { tonnage: 20 }))
      await requestCancelPrn(repo, await issuePrn(repo, { tonnage: 75 }))
      await cancelPrn(
        repo,
        await requestCancelPrn(repo, await issuePrn(repo, { tonnage: 75 }))
      )
    })

    const result = await getIssuedTonnage(repo, defaultParams)

    expect(result).toEqual({ issuedTonnage: 50 })
  })
})
