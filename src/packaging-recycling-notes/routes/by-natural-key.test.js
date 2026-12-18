import {
  toAccreditationNumber,
  toRegistrationNumber
} from '#domain/organisations/numbers.js'
import { ObjectId } from 'mongodb'
import { toYear } from '#common/helpers/dates/year.js'
import {
  createInMemoryOrganisationReadRepository,
  accreditationsByYear,
  buildReadAccreditation,
  buildReadOrganisation,
  buildReadReprocessorRegistration,
  ACCREDITATION_NUMBER,
  REPROCESSOR_NUMBER
} from '#organisation-read-model/test-support.js'
import { StatusCodes } from 'http-status-codes'

import { createTestServer } from '#test/create-test-server.js'
import { createLaggingStores } from '#common/helpers/lagging-store.js'
import {
  asOperator,
  asServiceMaintainer,
  asServiceMaintainerWrite
} from '#test/inject-auth.js'
import { createMockLogger } from '#test/mock-logger.js'
import { partialMock } from '#test/type-helpers.js'
import { setupAuthContext } from '#vite/helpers/setup-auth-mocking.js'
import { PRN_STATUS } from '#packaging-recycling-notes/domain/model.js'
import {
  buildAccreditationSnapshot,
  buildAwaitingAcceptancePrn,
  buildAwaitingAuthorisationPrn,
  buildCancelledPrn,
  buildDeletedPrn,
  buildDraftPrn,
  underAccreditation
} from '#packaging-recycling-notes/repository/contract/test-data.js'
import { createInMemoryPackagingRecyclingNotesRepository } from '#packaging-recycling-notes/repository/inmemory.js'
import { seedPrns } from '#packaging-recycling-notes/repository/contract/seed-prns.js'
import { createInMemoryReportsRepository } from '#reports/test-support.js'
import {
  buildLedgerEvent,
  buildPrnCreatedEvent,
  buildPrnCreationCancelledEvent,
  buildPrnIssuedEvent,
  createInMemoryLedgerRepository
} from '#waste-balances/test-support.js'
import { body } from '#routes/organisations/organisation-view-test-helpers.js'

/**
 * @import { PackagingRecyclingNotesRepository } from '#packaging-recycling-notes/repository/port.js'
 * @import { WasteBalanceLedgerRepository } from '#waste-balances/repository/ledger-port.js'
 * @import { LedgerEvent } from '#waste-balances/repository/ledger-schema.js'
 */

vi.mock('@defra/cdp-auditing', () => ({ audit: vi.fn() }))

const accredited = buildReadAccreditation({
  accreditationNumber: ACCREDITATION_NUMBER
})
const registration = {
  registrationNumber: toRegistrationNumber(REPROCESSOR_NUMBER)
}
const organisation = buildReadOrganisation({
  registrations: {
    [REPROCESSOR_NUMBER]: buildReadReprocessorRegistration({
      accreditations: accreditationsByYear(accredited)
    })
  }
})

const ownNumbers = {
  organisationNumber: organisation.organisationNumber,
  registrationNumber: registration.registrationNumber,
  accreditationNumber: ACCREDITATION_NUMBER
}
/**
 * A ledger event under the accreditation for 100 tonnes of the note.
 *
 * @param {string} prnId
 * @param {Pick<LedgerEvent, 'number' | 'openingBalance' | 'closingBalance'>} overrides
 */
const ownNoteEvent = (prnId, overrides) => ({
  ...ownNumbers,
  payload: { prnId, amount: 100 },
  ...overrides
})
/**
 * The ledger event that issues the note under `prnNumber`.
 *
 * @param {string} prnId
 * @param {string} prnNumber
 * @param {Pick<LedgerEvent, 'number' | 'openingBalance' | 'closingBalance'>} overrides
 */
const ownNoteIssuedEvent = (prnId, prnNumber, overrides) =>
  buildPrnIssuedEvent({
    ...ownNoteEvent(prnId, overrides),
    payload: { prnId, amount: 100, prnNumber }
  })
const otherNumbers = {
  ...ownNumbers,
  accreditationNumber: toAccreditationNumber('A26ER9999999999PA')
}

const fullSiteAddress = {
  line1: '1 Test Street',
  line2: 'Unit 4',
  town: 'Testville',
  county: 'Testshire',
  postcode: 'SW1A 1AA',
  country: 'England'
}

const draft = {
  id: new ObjectId().toString(),
  ...buildDraftPrn({
    ...underAccreditation(ownNumbers),
    createdAt: new Date('2026-03-01T10:00:00Z'),
    notes: 'For the spring run'
  })
}
draft.accreditation.siteAddress = fullSiteAddress
const issued = {
  id: new ObjectId().toString(),
  ...buildAwaitingAcceptancePrn({
    ...underAccreditation(ownNumbers),
    createdAt: new Date('2026-04-01T10:00:00Z'),
    issuedToOrganisation: {
      id: 'producer-1',
      name: 'Producer Ltd',
      tradingName: 'Producer',
      registrationType: 'COMPLIANCE_SCHEME'
    }
  })
}
const exported = {
  id: new ObjectId().toString(),
  ...buildCancelledPrn({
    ...underAccreditation(ownNumbers),
    organisation: {
      organisationNumber: ownNumbers.organisationNumber,
      name: 'Test Organisation',
      tradingName: 'Test Trading'
    },
    accreditation: buildAccreditationSnapshot({
      accreditationNumber: ownNumbers.accreditationNumber,
      material: 'glass',
      glassRecyclingProcess: 'glass_re_melt',
      siteAddress: undefined
    }),
    isExport: true,
    createdAt: new Date('2026-02-01T10:00:00Z')
  })
}
const deleted = {
  id: new ObjectId().toString(),
  ...buildDeletedPrn(underAccreditation(ownNumbers))
}
const elsewhere = {
  id: new ObjectId().toString(),
  ...buildAwaitingAcceptancePrn(underAccreditation(otherNumbers))
}
const underOtherRegistration = {
  id: new ObjectId().toString(),
  ...buildAwaitingAcceptancePrn(
    underAccreditation({
      ...ownNumbers,
      registrationNumber: toRegistrationNumber('R26ER9999999999PA')
    })
  )
}

/** @param {{ payload: string }} response */
const idsOf = (response) =>
  body(response).items.map((/** @type {{ id: string }} */ { id }) => id)

const issuingOrganisation = {
  organisationNumber: organisation.organisationNumber,
  name: 'Test Organisation'
}

const prns = `/organisations/${organisation.organisationNumber}/registrations/${REPROCESSOR_NUMBER}/accreditations/2026/packaging-recycling-notes`

describe('PRN routes by natural key', () => {
  setupAuthContext()

  /** @type {Awaited<ReturnType<typeof createTestServer>>} */
  let server
  /** @type {PackagingRecyclingNotesRepository} */
  let packagingRecyclingNotesRepository
  /** @type {WasteBalanceLedgerRepository} */
  let ledgerRepository

  /** @param {{ cancellationEnabled?: boolean }} [options] */
  const startServer = async ({ cancellationEnabled = true } = {}) => {
    const laggingStores = createLaggingStores()
    const prnRepositoryFactory =
      createInMemoryPackagingRecyclingNotesRepository(
        [draft, issued, exported, deleted, elsewhere, underOtherRegistration],
        [],
        laggingStores
      )
    packagingRecyclingNotesRepository = prnRepositoryFactory(createMockLogger())
    ledgerRepository = createInMemoryLedgerRepository(
      [
        partialMock(
          buildLedgerEvent({
            ...ownNumbers,
            number: 1,
            payload: { summaryLogId: 'log-1', creditTotal: 500 },
            openingBalance: { amount: 0, availableAmount: 0 },
            closingBalance: { amount: 500, availableAmount: 500 }
          })
        )
      ],
      laggingStores
    )()

    server = await createTestServer({
      laggingStores,
      repositories: {
        organisationReadRepository: createInMemoryOrganisationReadRepository([
          organisation
        ]),
        packagingRecyclingNotesRepository: prnRepositoryFactory,
        ledgerRepository: () => ledgerRepository,
        reportsRepository: createInMemoryReportsRepository()
      },
      config: { featureFlags: { prnAdminCancellation: cancellationEnabled } }
    })
  }

  /**
   * Puts in a PRN that is already stored before the request under test.
   *
   * @param {Omit<import('#packaging-recycling-notes/domain/model.js').PackagingRecyclingNote, 'id'>} prn
   */
  const seedPrn = async (prn) => {
    const [seeded] = await seedPrns(
      packagingRecyclingNotesRepository,
      server.laggingStores,
      prn
    )
    return seeded
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-06-01T00:00:00.000Z'))
  })

  afterEach(async () => {
    vi.useRealTimers()
    await server.stop()
  })

  describe('the collection', () => {
    beforeEach(() => startServer())

    it("serves the accreditation's PRNs that are not deleted, newest first", async () => {
      const response = await server.inject({ url: prns, ...asOperator() })

      expect(response.statusCode).toBe(StatusCodes.OK)
      expect(idsOf(response)).toStrictEqual([issued.id, draft.id, exported.id])
    })

    it("serves an issued PRN with its number, its issue with the issuer's position and every status change", async () => {
      const response = await server.inject({ url: prns, ...asOperator() })

      expect(body(response).items[0]).toStrictEqual({
        id: issued.id,
        prnNumber: issued.prnNumber,
        status: {
          current: PRN_STATUS.AWAITING_ACCEPTANCE,
          timeline: [
            {
              status: PRN_STATUS.DRAFT,
              at: issued.status.history[0]?.at.toISOString(),
              by: { name: 'Creator User' }
            },
            {
              status: PRN_STATUS.AWAITING_AUTHORISATION,
              at: issued.status.history[1]?.at.toISOString(),
              by: { name: 'Raiser User' }
            },
            {
              status: PRN_STATUS.AWAITING_ACCEPTANCE,
              at: issued.status.history[2]?.at.toISOString(),
              by: { name: 'Issuer User' }
            }
          ]
        },
        issuedToOrganisation: {
          id: 'producer-1',
          name: 'Producer Ltd',
          tradingName: 'Producer',
          registrationType: 'COMPLIANCE_SCHEME'
        },
        issuer: {
          ...issuingOrganisation,
          registration: {
            registrationNumber: REPROCESSOR_NUMBER,
            accreditation: {
              accreditationNumber: issued.accreditation.accreditationNumber,
              accreditationYear: 2026,
              wasteProcessingType: 'reprocessor',
              material: 'plastic',
              submittedToRegulator: { code: 'ea' },
              siteAddress: { line1: '1 Test Street', postcode: 'SW1A 1AA' }
            }
          }
        },
        tonnage: issued.tonnage,
        processToBeUsed: 'R3',
        isDecemberWaste: false,
        obligationYear: issued.obligationYear,
        obligation: { year: issued.obligationYear, allowedYears: [2026] },
        createdAt: '2026-04-01T10:00:00.000Z',
        issued: {
          at: issued.status.issued?.at.toISOString(),
          by: { name: 'Issuer User', position: 'Manager' }
        },
        regulatorCancellable: true
      })
    })

    it('serves the obligation years a December PRN can be accepted towards', async () => {
      const { id } = await seedPrn(
        buildAwaitingAcceptancePrn({
          ...underAccreditation(ownNumbers),
          isDecemberWaste: true
        })
      )

      const response = await server.inject({
        url: `${prns}/${id}`,
        ...asOperator()
      })

      expect(body(response).obligation).toStrictEqual({
        year: 2026,
        allowedYears: [2026, 2027]
      })
    })

    it('serves a draft PRN with no number', async () => {
      const response = await server.inject({ url: prns, ...asOperator() })

      expect(body(response).items[1]).toStrictEqual({
        id: draft.id,
        status: {
          current: PRN_STATUS.DRAFT,
          timeline: [
            {
              status: PRN_STATUS.DRAFT,
              at: draft.status.history[0]?.at.toISOString(),
              by: { name: 'Creator User' }
            }
          ]
        },
        issuedToOrganisation: {
          id: draft.issuedToOrganisation.id,
          name: draft.issuedToOrganisation.name,
          tradingName: draft.issuedToOrganisation.tradingName
        },
        issuer: {
          ...issuingOrganisation,
          registration: {
            registrationNumber: REPROCESSOR_NUMBER,
            accreditation: {
              accreditationNumber: draft.accreditation.accreditationNumber,
              accreditationYear: 2026,
              wasteProcessingType: 'reprocessor',
              material: 'plastic',
              submittedToRegulator: { code: 'ea' },
              siteAddress: fullSiteAddress
            }
          }
        },
        tonnage: draft.tonnage,
        processToBeUsed: 'R3',
        isDecemberWaste: false,
        obligationYear: draft.obligationYear,
        obligation: { year: draft.obligationYear, allowedYears: [2026] },
        notes: 'For the spring run',
        createdAt: '2026-03-01T10:00:00.000Z',
        regulatorCancellable: false
      })
    })

    it("serves an exporter's PRN with its trading name and resolved material", async () => {
      const response = await server.inject({ url: prns, ...asOperator() })

      expect(body(response).items[2]).toMatchObject({
        issuer: {
          organisationNumber: organisation.organisationNumber,
          name: 'Test Organisation',
          tradingName: 'Test Trading',
          registration: {
            accreditation: {
              wasteProcessingType: 'exporter',
              material: 'glass_re_melt'
            }
          }
        }
      })
      const { accreditation: served } =
        body(response).items[2].issuer.registration
      expect(served).not.toHaveProperty('glassRecyclingProcess')
      expect(served).not.toHaveProperty('siteAddress')
    })

    describe('when the ledger is ahead of a stored PRN', () => {
      const AFTER_CREATION = { amount: 500, availableAmount: 400 }

      /** @param {Parameters<typeof ownNoteEvent>[1]} overrides */
      const draftEvent = (overrides) => ownNoteEvent(draft.id, overrides)

      beforeEach(async () => {
        await ledgerRepository.appendEvents([
          buildPrnCreatedEvent(
            draftEvent({
              number: 2,
              openingBalance: { amount: 500, availableAmount: 500 },
              closingBalance: AFTER_CREATION
            })
          )
        ])
      })

      it('serves the PRN as the ledger has it', async () => {
        await ledgerRepository.appendEvents([
          ownNoteIssuedEvent(draft.id, 'ER26000002', {
            number: 3,
            openingBalance: AFTER_CREATION,
            closingBalance: { amount: 400, availableAmount: 400 }
          })
        ])
        await server.laggingStores.settled()

        const response = await server.inject({
          url: `${prns}?statuses=awaiting_acceptance`,
          ...asOperator()
        })

        expect(idsOf(response)).toStrictEqual([issued.id, draft.id])
      })

      it('leaves out a PRN the ledger has deleted', async () => {
        await ledgerRepository.appendEvents([
          buildPrnCreationCancelledEvent(
            draftEvent({
              number: 3,
              openingBalance: AFTER_CREATION,
              closingBalance: { amount: 500, availableAmount: 500 }
            })
          )
        ])
        await server.laggingStores.settled()

        const response = await server.inject({ url: prns, ...asOperator() })

        expect(idsOf(response)).toStrictEqual([issued.id, exported.id])
      })
    })

    it('filters by status', async () => {
      const response = await server.inject({
        url: `${prns}?statuses=draft,cancelled`,
        ...asOperator()
      })

      expect(idsOf(response)).toStrictEqual([draft.id, exported.id])
    })

    it('refuses to filter by a status it never serves', async () => {
      const response = await server.inject({
        url: `${prns}?statuses=deleted`,
        ...asOperator()
      })

      expect(response.statusCode).toBe(StatusCodes.UNPROCESSABLE_ENTITY)
    })

    it('finds a PRN by its number', async () => {
      const response = await server.inject({
        url: `${prns}?prnNumber=${issued.prnNumber}`,
        ...asOperator()
      })

      expect(idsOf(response)).toStrictEqual([issued.id])
    })

    it('serves an admin', async () => {
      const response = await server.inject({
        url: prns,
        ...asServiceMaintainer()
      })

      expect(response.statusCode).toBe(StatusCodes.OK)
    })

    it('is not found for a year the registration has no accreditation', async () => {
      const response = await server.inject({
        url: prns.replace('/2026/', '/2025/'),
        ...asOperator()
      })

      expect(response.statusCode).toBe(StatusCodes.NOT_FOUND)
    })
  })

  describe('a PRN numbered but not yet issued', () => {
    const reservedNumber = 'ER26000001'

    /** @type {string} */
    let reservedId

    beforeEach(async () => {
      await startServer()
      ;({ id: reservedId } = await seedPrn(
        buildAwaitingAuthorisationPrn({
          ...underAccreditation(ownNumbers),
          prnNumber: reservedNumber
        })
      ))
    })

    it('is served in the collection with no number', async () => {
      const response = await server.inject({ url: prns, ...asOperator() })

      expect(response.statusCode).toBe(StatusCodes.OK)
      const reserved = body(response).items.find(
        (/** @type {{ id: string }} */ { id }) => id === reservedId
      )
      expect(reserved).not.toHaveProperty('prnNumber')
    })

    it('is served on its own with no number', async () => {
      const response = await server.inject({
        url: `${prns}/${reservedId}`,
        ...asOperator()
      })

      expect(response.statusCode).toBe(StatusCodes.OK)
      expect(body(response)).not.toHaveProperty('prnNumber')
    })

    it('is not found by its number', async () => {
      const response = await server.inject({
        url: `${prns}?prnNumber=${reservedNumber}`,
        ...asOperator()
      })

      expect(idsOf(response)).toStrictEqual([])
    })

    it('is deleted and served with no number', async () => {
      const response = await server.inject({
        method: 'POST',
        url: `${prns}/${reservedId}/status`,
        payload: { status: PRN_STATUS.DELETED },
        ...asOperator()
      })

      expect(response.statusCode).toBe(StatusCodes.OK)
      expect(body(response)).toMatchObject({
        id: reservedId,
        status: { current: PRN_STATUS.DELETED }
      })
      expect(body(response)).not.toHaveProperty('prnNumber')
    })

    it('is served with its number once the ledger has issued it', async () => {
      const AFTER_CREATION = { amount: 500, availableAmount: 400 }
      await ledgerRepository.appendEvents([
        buildPrnCreatedEvent(
          ownNoteEvent(reservedId, {
            number: 2,
            openingBalance: { amount: 500, availableAmount: 500 },
            closingBalance: AFTER_CREATION
          })
        ),
        ownNoteIssuedEvent(reservedId, reservedNumber, {
          number: 3,
          openingBalance: AFTER_CREATION,
          closingBalance: { amount: 400, availableAmount: 400 }
        })
      ])
      await server.laggingStores.settled()

      const response = await server.inject({
        url: `${prns}?prnNumber=${reservedNumber}`,
        ...asOperator()
      })

      expect(body(response).items).toMatchObject([
        { id: reservedId, prnNumber: reservedNumber }
      ])
    })
  })

  describe('one PRN', () => {
    beforeEach(() => startServer())

    it('serves a PRN of the accreditation', async () => {
      const response = await server.inject({
        url: `${prns}/${draft.id}`,
        ...asOperator()
      })

      expect(response.statusCode).toBe(StatusCodes.OK)
      expect(body(response)).toMatchObject({
        id: draft.id,
        status: { current: PRN_STATUS.DRAFT }
      })
    })

    it('keeps changes that share a time in the order they were recorded', async () => {
      const at = new Date('2026-05-01T09:00:00.000Z')
      const { id } = await seedPrn(
        buildAwaitingAuthorisationPrn({
          ...underAccreditation(ownNumbers),
          status: {
            currentStatus: PRN_STATUS.AWAITING_AUTHORISATION,
            currentStatusAt: at,
            history: [
              { status: PRN_STATUS.DRAFT, at, by: { id: 'u1', name: 'A' } },
              {
                status: PRN_STATUS.AWAITING_AUTHORISATION,
                at,
                by: { id: 'u1', name: 'A' }
              }
            ]
          }
        })
      )

      const response = await server.inject({
        url: `${prns}/${id}`,
        ...asOperator()
      })

      expect(
        body(response).status.timeline.map(
          (/** @type {{ status: string }} */ { status }) => status
        )
      ).toStrictEqual([PRN_STATUS.DRAFT, PRN_STATUS.AWAITING_AUTHORISATION])
    })

    it.each([
      ['of another accreditation', elsewhere.id],
      ['of another registration', underOtherRegistration.id],
      ['that was deleted', deleted.id],
      ['that does not exist', new ObjectId().toString()]
    ])('is not found for a PRN %s', async (_, prnId) => {
      const response = await server.inject({
        url: `${prns}/${prnId}`,
        ...asOperator()
      })

      expect(response.statusCode).toBe(StatusCodes.NOT_FOUND)
    })
  })

  describe('commands', () => {
    beforeEach(() => startServer())

    it('creates a PRN under the accreditation', async () => {
      const response = await server.inject({
        method: 'POST',
        url: prns,
        payload: {
          issuedToOrganisation: { id: 'producer-2', name: 'Producer Two' },
          tonnage: 10
        },
        ...asOperator()
      })

      expect(response.statusCode).toBe(StatusCodes.CREATED)
      await server.laggingStores.settled()
      const created = await packagingRecyclingNotesRepository.findById(
        body(response).id
      )
      expect(created).toMatchObject({
        organisation: { organisationNumber: ownNumbers.organisationNumber },
        registration: { registrationNumber: ownNumbers.registrationNumber },
        accreditation: { accreditationNumber: ownNumbers.accreditationNumber }
      })
      expect(created?.organisation).not.toHaveProperty('id')
      expect(created).not.toHaveProperty('registrationId')
      expect(created?.accreditation).not.toHaveProperty('id')
    })

    it('should list a PRN raised in the January after the year under that year', async () => {
      vi.setSystemTime(new Date('2027-01-15T10:00:00.000Z'))
      const created = await server.inject({
        method: 'POST',
        url: prns,
        payload: {
          issuedToOrganisation: { id: 'producer-2', name: 'Producer Two' },
          tonnage: 10
        },
        ...asOperator()
      })

      await server.laggingStores.timePassesBetweenRequests()
      const response = await server.inject({ url: prns, ...asOperator() })

      expect(idsOf(response)).toContain(body(created).id)
    })

    it('serves the created PRN', async () => {
      const response = await server.inject({
        method: 'POST',
        url: prns,
        payload: {
          issuedToOrganisation: { id: 'producer-2', name: 'Producer Two' },
          tonnage: 10
        },
        ...asOperator({ name: 'Operator User' })
      })

      expect(body(response)).toStrictEqual({
        id: expect.any(String),
        status: {
          current: PRN_STATUS.DRAFT,
          timeline: [
            {
              status: PRN_STATUS.DRAFT,
              at: '2026-06-01T00:00:00.000Z',
              by: { name: 'Operator User' }
            }
          ]
        },
        issuedToOrganisation: { id: 'producer-2', name: 'Producer Two' },
        issuer: expect.objectContaining({
          organisationNumber: organisation.organisationNumber,
          registration: {
            registrationNumber: REPROCESSOR_NUMBER,
            accreditation: expect.objectContaining({
              accreditationNumber: accredited.accreditationNumber,
              wasteProcessingType: 'reprocessor',
              material: 'glass_re_melt'
            })
          }
        }),
        tonnage: 10,
        processToBeUsed: expect.any(String),
        isDecemberWaste: false,
        obligationYear: 2026,
        obligation: { year: 2026, allowedYears: [2026] },
        createdAt: '2026-06-01T00:00:00.000Z',
        regulatorCancellable: false
      })
    })

    it("changes a PRN's status", async () => {
      const response = await server.inject({
        method: 'POST',
        url: `${prns}/${draft.id}/status`,
        payload: { status: PRN_STATUS.AWAITING_AUTHORISATION },
        ...asOperator({ name: 'Operator User' })
      })

      expect(response.statusCode).toBe(StatusCodes.OK)
      expect(body(response)).toMatchObject({
        id: draft.id,
        status: { current: PRN_STATUS.AWAITING_AUTHORISATION },
        notes: 'For the spring run'
      })
      expect(body(response).status.timeline.at(-1)).toStrictEqual({
        status: PRN_STATUS.AWAITING_AUTHORISATION,
        at: '2026-06-01T00:00:00.000Z',
        by: { name: 'Operator User' }
      })
      expect(body(response)).not.toHaveProperty('prnNumber')
    })

    it('draws a raised PRN from the ledger of an accreditation that has no database id', async () => {
      await server.inject({
        method: 'POST',
        url: `${prns}/${draft.id}/status`,
        payload: { status: PRN_STATUS.AWAITING_AUTHORISATION },
        ...asOperator()
      })
      await server.laggingStores.settled()

      const latest = (
        await ledgerRepository.findLedgerHead({
          ...ownNumbers,
          year: toYear(2026)
        })
      ).value?.latest
      expect(latest).toMatchObject({
        kind: 'prn-created',
        payload: { prnId: draft.id },
        closingBalance: {
          amount: 500,
          availableAmount: 500 - draft.tonnage
        }
      })
    })

    it("refuses a status change to another accreditation's PRN", async () => {
      const response = await server.inject({
        method: 'POST',
        url: `${prns}/${elsewhere.id}/status`,
        payload: { status: PRN_STATUS.ACCEPTED },
        ...asOperator()
      })

      expect(response.statusCode).toBe(StatusCodes.NOT_FOUND)
    })

    it('serves December eligibility', async () => {
      const response = await server.inject({
        url: `${prns}/december-prn-eligibility`,
        ...asOperator()
      })

      expect(response.statusCode).toBe(StatusCodes.OK)
      expect(body(response)).toStrictEqual({
        mode: expect.any(String),
        windowOpen: false
      })
    })
  })

  describe('cancelling', () => {
    it('cancels a PRN of the accreditation', async () => {
      await startServer()

      const response = await server.inject({
        method: 'POST',
        url: `${prns}/${issued.id}/cancel`,
        ...asServiceMaintainerWrite({ name: 'Maintainer User' })
      })

      expect(response.statusCode).toBe(StatusCodes.OK)
      expect(body(response)).toMatchObject({
        id: issued.id,
        prnNumber: issued.prnNumber,
        status: { current: PRN_STATUS.CANCELLED },
        regulatorCancellable: false
      })
      expect(body(response).status.timeline.at(-1)).toStrictEqual({
        status: PRN_STATUS.CANCELLED,
        at: '2026-06-01T00:00:00.000Z',
        by: { name: 'Maintainer User' }
      })
    })

    it.each([
      ['another accreditation', elsewhere.id],
      ['another registration', underOtherRegistration.id]
    ])("is not found for %s's PRN", async (_, prnId) => {
      await startServer()

      const response = await server.inject({
        method: 'POST',
        url: `${prns}/${prnId}/cancel`,
        ...asServiceMaintainerWrite()
      })

      expect(response.statusCode).toBe(StatusCodes.NOT_FOUND)
      expect(
        (await packagingRecyclingNotesRepository.findById(prnId))?.status
          .currentStatus
      ).toBe(PRN_STATUS.AWAITING_ACCEPTANCE)
    })

    it('is not served while admin cancellation is switched off', async () => {
      await startServer({ cancellationEnabled: false })

      const response = await server.inject({
        method: 'POST',
        url: `${prns}/${issued.id}/cancel`,
        ...asServiceMaintainerWrite()
      })

      expect(response.statusCode).toBe(StatusCodes.NOT_FOUND)
    })
  })
})
