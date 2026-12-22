import { assert, describe, expect } from 'vitest'
import { randomUUID } from 'crypto'

import {
  toOrganisationNumber,
  toRegistrationNumber
} from '#domain/organisations/numbers.js'
import {
  buildOverseasSiteMatchDecision,
  buildPendingApplication
} from './contract/test-data.js'

/** @import { Application, CounterpartCopy, OverseasSiteMatchDecision, OverseasSiteMatchDecisionsRepository, OverseasSiteRecord } from './port.js' */

/**
 * A registration number no other test uses, so tests can share a store.
 *
 * @param {string} [suffix]
 */
const uniqueRegistrationNumber = (suffix = '') =>
  toRegistrationNumber(
    `R${randomUUID().replaceAll('-', '').toUpperCase().slice(0, 16)}${suffix}`
  )

/**
 * A copy no other test chooses.
 *
 * @returns {CounterpartCopy}
 */
const uniqueCopy = () => ({
  year: 2027,
  applicationReference: `APP-${randomUUID()}`,
  siteId: 1
})

/**
 * A made-up decision for a site and a copy no other test uses.
 *
 * @param {Partial<OverseasSiteMatchDecision>} [overrides]
 */
const uniqueDecision = (overrides = {}) =>
  buildOverseasSiteMatchDecision({
    registrationNumber: uniqueRegistrationNumber(),
    counterpart: [uniqueCopy()],
    ...overrides
  })

/**
 * @param {import('vitest').TestAPI<{ overseasSiteMatchDecisionsRepository: () => OverseasSiteMatchDecisionsRepository }>} it
 */
export const testOverseasSiteMatchDecisionsRepositoryContract = (it) => {
  describe('create and find', () => {
    it('finds a created decision', async ({
      overseasSiteMatchDecisionsRepository
    }) => {
      const repository = overseasSiteMatchDecisionsRepository()
      const decision = uniqueDecision()

      const result = await repository.create(decision)

      expect(result).toEqual({ outcome: 'created' })
      expect(await repository.find(decision)).toEqual(decision)
    })

    it('finds nothing for a site with no decision', async ({
      overseasSiteMatchDecisionsRepository
    }) => {
      const repository = overseasSiteMatchDecisionsRepository()

      expect(
        await repository.find({
          organisationNumber: toOrganisationNumber('500001'),
          registrationNumber: uniqueRegistrationNumber(),
          orsId: '001'
        })
      ).toBeNull()
    })

    it('refuses a second decision for the same site, keeping the first', async ({
      overseasSiteMatchDecisionsRepository
    }) => {
      const repository = overseasSiteMatchDecisionsRepository()
      const registrationNumber = uniqueRegistrationNumber()
      const first = uniqueDecision({ registrationNumber })
      await repository.create(first)

      const result = await repository.create(
        uniqueDecision({
          registrationNumber,
          counterpart: [],
          reason: 'Second'
        })
      )

      expect(result).toEqual({ outcome: 'decision-exists' })
      expect(await repository.find(first)).toEqual(first)
    })

    it('keeps decisions for other sites in the registration apart', async ({
      overseasSiteMatchDecisionsRepository
    }) => {
      const repository = overseasSiteMatchDecisionsRepository()
      const registrationNumber = uniqueRegistrationNumber()
      const one = uniqueDecision({
        registrationNumber,
        orsId: '001'
      })
      await repository.create(one)
      await repository.create(
        uniqueDecision({
          registrationNumber,
          orsId: '002',
          counterpart: []
        })
      )

      expect(await repository.find(one)).toEqual(one)
    })

    it('finds nothing for the site under another organisation', async ({
      overseasSiteMatchDecisionsRepository
    }) => {
      const repository = overseasSiteMatchDecisionsRepository()
      const decision = uniqueDecision()
      await repository.create(decision)

      expect(
        await repository.find({
          ...decision,
          organisationNumber: toOrganisationNumber('500002')
        })
      ).toBeNull()
    })

    it('refuses a decision that chooses a copy another decision holds', async ({
      overseasSiteMatchDecisionsRepository
    }) => {
      const repository = overseasSiteMatchDecisionsRepository()
      const copy = uniqueCopy()
      const first = uniqueDecision({ counterpart: [uniqueCopy(), copy] })
      await repository.create(first)
      const second = uniqueDecision({ counterpart: [copy] })

      const result = await repository.create(second)

      expect(result).toEqual({ outcome: 'counterpart-already-chosen' })
      expect(await repository.find(second)).toBeNull()
      expect(await repository.find(first)).toEqual(first)
    })

    it('refuses a copy with no application reference that another decision holds', async ({
      overseasSiteMatchDecisionsRepository
    }) => {
      const repository = overseasSiteMatchDecisionsRepository()
      const copy = {
        year: 2027,
        siteId: Number.parseInt(randomUUID().slice(0, 8), 16)
      }
      await repository.create(uniqueDecision({ counterpart: [copy] }))

      const result = await repository.create(
        uniqueDecision({ counterpart: [copy] })
      )

      expect(result).toEqual({ outcome: 'counterpart-already-chosen' })
    })

    it('tells copies apart by year, application reference and site ID alone', async ({
      overseasSiteMatchDecisionsRepository
    }) => {
      const repository = overseasSiteMatchDecisionsRepository()
      const applicationReference = `APP-${randomUUID()}`
      const otherReference = `APP-${randomUUID()}`
      await repository.create(
        uniqueDecision({
          counterpart: [
            { year: 2027, applicationReference, siteId: 1 },
            { year: 2028, applicationReference: otherReference, siteId: 2 }
          ]
        })
      )

      const results = await Promise.all(
        [
          { year: 2028, applicationReference, siteId: 1 },
          { year: 2027, applicationReference: otherReference, siteId: 1 },
          { year: 2027, applicationReference, siteId: 2 },
          { year: 2027, applicationReference: otherReference, siteId: 2 }
        ].map((copy) =>
          repository.create(uniqueDecision({ counterpart: [copy] }))
        )
      )

      expect(results).toEqual(Array(4).fill({ outcome: 'created' }))
    })

    it('lets any number of decisions choose no counterpart', async ({
      overseasSiteMatchDecisionsRepository
    }) => {
      const repository = overseasSiteMatchDecisionsRepository()

      const results = await Promise.all(
        [1, 2].map(() => repository.create(uniqueDecision({ counterpart: [] })))
      )

      expect(results).toEqual(Array(2).fill({ outcome: 'created' }))
    })

    it('hands back a copy that changing does not change the store', async ({
      overseasSiteMatchDecisionsRepository
    }) => {
      const repository = overseasSiteMatchDecisionsRepository()
      const decision = uniqueDecision()
      await repository.create(decision)

      const found = /** @type {OverseasSiteMatchDecision | null} */ (
        await repository.find(decision)
      )
      found?.counterpart?.pop()

      expect(await repository.find(decision)).toEqual(decision)
    })
  })

  describe('change', () => {
    const decidedBy = { id: 'user-2', email: 'second@example.com' }
    const decidedAt = new Date('2026-12-02T10:00:00.000Z')

    it('changes only what the change names, and who decided and when', async ({
      overseasSiteMatchDecisionsRepository
    }) => {
      const repository = overseasSiteMatchDecisionsRepository()
      const decision = uniqueDecision({
        reason: 'Same name'
      })
      await repository.create(decision)
      const changed = { ...decision, counterpart: [], decidedBy, decidedAt }

      const result = await repository.change(decision, {
        counterpart: [],
        decidedBy,
        decidedAt
      })

      expect(result).toEqual({ outcome: 'changed', decision: changed })
      expect(await repository.find(decision)).toEqual(changed)
    })

    it('changes the counterpart and clears the reason', async ({
      overseasSiteMatchDecisionsRepository
    }) => {
      const repository = overseasSiteMatchDecisionsRepository()
      const decision = uniqueDecision({
        reason: 'Same name'
      })
      await repository.create(decision)
      const counterpart = [{ year: 2028, siteId: 2 }, uniqueCopy()]

      await repository.change(decision, {
        counterpart,
        reason: '',
        decidedBy,
        decidedAt
      })

      expect(await repository.find(decision)).toEqual({
        ...decision,
        counterpart,
        reason: '',
        decidedBy,
        decidedAt
      })
    })

    it('hands back a copy that changing does not change the store', async ({
      overseasSiteMatchDecisionsRepository
    }) => {
      const repository = overseasSiteMatchDecisionsRepository()
      const decision = uniqueDecision()
      await repository.create(decision)

      const result = await repository.change(decision, {
        reason: 'Checked',
        decidedBy,
        decidedAt
      })
      assert(result.outcome === 'changed')
      result.decision.counterpart?.pop()

      const found = /** @type {OverseasSiteMatchDecision | null} */ (
        await repository.find(decision)
      )
      expect(found?.counterpart).toEqual(decision.counterpart)
    })

    it('refuses a change to a copy another decision holds, keeping both', async ({
      overseasSiteMatchDecisionsRepository
    }) => {
      const repository = overseasSiteMatchDecisionsRepository()
      const holder = uniqueDecision()
      const decision = uniqueDecision()
      await repository.create(holder)
      await repository.create(decision)

      const result = await repository.change(decision, {
        counterpart: holder.counterpart,
        decidedBy,
        decidedAt
      })

      expect(result).toEqual({ outcome: 'counterpart-already-chosen' })
      expect(await repository.find(decision)).toEqual(decision)
      expect(await repository.find(holder)).toEqual(holder)
    })

    it('lets a decision keep the copies it holds', async ({
      overseasSiteMatchDecisionsRepository
    }) => {
      const repository = overseasSiteMatchDecisionsRepository()
      const held = uniqueCopy()
      const decision = uniqueDecision({ counterpart: [held] })
      await repository.create(decision)

      const result = await repository.change(decision, {
        counterpart: [held, uniqueCopy()],
        decidedBy,
        decidedAt
      })

      expect(result).toEqual(expect.objectContaining({ outcome: 'changed' }))
    })

    it('changes nothing for a site with no decision', async ({
      overseasSiteMatchDecisionsRepository
    }) => {
      const repository = overseasSiteMatchDecisionsRepository()
      const key = {
        organisationNumber: toOrganisationNumber('500001'),
        registrationNumber: uniqueRegistrationNumber(),
        orsId: '001'
      }

      expect(
        await repository.change(key, { reason: 'x', decidedBy, decidedAt })
      ).toEqual({ outcome: 'no-decision' })
      expect(await repository.find(key)).toBeNull()
    })
  })

  describe('remove', () => {
    it('removes a decision', async ({
      overseasSiteMatchDecisionsRepository
    }) => {
      const repository = overseasSiteMatchDecisionsRepository()
      const decision = uniqueDecision()
      await repository.create(decision)

      const result = await repository.remove(decision)

      expect(result).toEqual({ removed: true })
      expect(await repository.find(decision)).toBeNull()
    })

    it('says nothing was removed for a site with no decision', async ({
      overseasSiteMatchDecisionsRepository
    }) => {
      const repository = overseasSiteMatchDecisionsRepository()

      expect(
        await repository.remove({
          organisationNumber: toOrganisationNumber('500001'),
          registrationNumber: uniqueRegistrationNumber(),
          orsId: '001'
        })
      ).toEqual({ removed: false })
    })
  })

  describe('list', () => {
    it('lists each decision once, by registration number and then by ORS ID', async ({
      overseasSiteMatchDecisionsRepository
    }) => {
      const repository = overseasSiteMatchDecisionsRepository()
      const registrationNumber = uniqueRegistrationNumber()
      const laterRegistrationNumber = toRegistrationNumber(
        `${registrationNumber}B`
      )
      const first = uniqueDecision({
        registrationNumber,
        orsId: '001'
      })
      const second = uniqueDecision({
        registrationNumber,
        orsId: '010'
      })
      const third = uniqueDecision({
        registrationNumber: laterRegistrationNumber,
        orsId: '002'
      })
      for (const decision of [second, third, first]) {
        await repository.create(decision)
      }
      const changed = { ...second, counterpart: [] }
      await repository.change(second, {
        counterpart: [],
        decidedBy: second.decidedBy,
        decidedAt: second.decidedAt
      })

      const listed = await repository.list()

      /** @param {OverseasSiteRecord} decision */
      const isOneOfThese = (decision) =>
        decision.registrationNumber.startsWith(registrationNumber)
      expect(listed.filter(isOneOfThese)).toEqual([first, changed, third])
    })
  })

  describe('a site that needs investigating', () => {
    const decidedBy = { id: 'user-2', email: 'second@example.com' }
    const decidedAt = new Date('2026-12-02T10:00:00.000Z')
    const reason = 'Two applications name this site differently'

    it('keeps and lists a decision whose counterpart is not decided yet', async ({
      overseasSiteMatchDecisionsRepository
    }) => {
      const repository = overseasSiteMatchDecisionsRepository()
      const decision = uniqueDecision({ counterpart: null, reason })

      const result = await repository.create(decision)

      expect(result).toEqual({ outcome: 'created' })
      expect(await repository.find(decision)).toEqual(decision)
      expect(
        (await repository.list()).filter(
          ({ registrationNumber }) =>
            registrationNumber === decision.registrationNumber
        )
      ).toEqual([decision])
    })

    it('lets any number of sites need investigating', async ({
      overseasSiteMatchDecisionsRepository
    }) => {
      const repository = overseasSiteMatchDecisionsRepository()

      const results = await Promise.all(
        [1, 2].map(() =>
          repository.create(uniqueDecision({ counterpart: null, reason }))
        )
      )

      expect(results).toEqual(Array(2).fill({ outcome: 'created' }))
    })

    it('never conflicts with the copies another decision holds', async ({
      overseasSiteMatchDecisionsRepository
    }) => {
      const repository = overseasSiteMatchDecisionsRepository()
      await repository.create(uniqueDecision())
      const decision = uniqueDecision({ counterpart: null, reason })

      expect(await repository.create(decision)).toEqual({
        outcome: 'created'
      })
    })

    it('decides the counterpart later', async ({
      overseasSiteMatchDecisionsRepository
    }) => {
      const repository = overseasSiteMatchDecisionsRepository()
      const decision = uniqueDecision({ counterpart: null, reason })
      await repository.create(decision)
      const counterpart = [uniqueCopy()]

      const result = await repository.change(decision, {
        counterpart,
        reason: '',
        decidedBy,
        decidedAt
      })

      expect(result).toEqual({
        outcome: 'changed',
        decision: { ...decision, counterpart, reason: '', decidedBy, decidedAt }
      })
    })

    it('refuses deciding later on a copy another decision holds', async ({
      overseasSiteMatchDecisionsRepository
    }) => {
      const repository = overseasSiteMatchDecisionsRepository()
      const holder = uniqueDecision()
      await repository.create(holder)
      const decision = uniqueDecision({ counterpart: null, reason })
      await repository.create(decision)

      const result = await repository.change(decision, {
        counterpart: holder.counterpart,
        reason: '',
        decidedBy,
        decidedAt
      })

      expect(result).toEqual({ outcome: 'counterpart-already-chosen' })
      expect(await repository.find(decision)).toEqual(decision)
    })

    it('flags a decided site, freeing the copies it held for another decision', async ({
      overseasSiteMatchDecisionsRepository
    }) => {
      const repository = overseasSiteMatchDecisionsRepository()
      const decision = uniqueDecision()
      await repository.create(decision)

      const result = await repository.change(decision, {
        counterpart: null,
        reason,
        decidedBy,
        decidedAt
      })

      expect(result).toEqual({
        outcome: 'changed',
        decision: {
          ...decision,
          counterpart: null,
          reason,
          decidedBy,
          decidedAt
        }
      })
      expect(
        await repository.create(
          uniqueDecision({ counterpart: decision.counterpart })
        )
      ).toEqual({ outcome: 'created' })
    })
  })
  describe('a site whose registration has been applied', () => {
    /** @param {OverseasSiteMatchDecision} decision */
    const keyOf = ({ organisationNumber, registrationNumber, orsId }) => ({
      organisationNumber,
      registrationNumber,
      orsId
    })

    const uniqueKey = () => keyOf(uniqueDecision())

    it('gives a site no person decided a record of its application alone', async ({
      overseasSiteMatchDecisionsRepository
    }) => {
      const repository = overseasSiteMatchDecisionsRepository()
      const key = uniqueKey()
      const application = buildPendingApplication()

      const record = await repository.recordApplication(key, application)

      expect(record).toEqual({ ...key, application })
      expect(await repository.find(key)).toEqual({ ...key, application })
    })

    it("keeps a person's decision beside the application", async ({
      overseasSiteMatchDecisionsRepository
    }) => {
      const repository = overseasSiteMatchDecisionsRepository()
      const decision = uniqueDecision()
      await repository.create(decision)
      const application = buildPendingApplication()

      const record = await repository.recordApplication(
        keyOf(decision),
        application
      )

      expect(record).toEqual({ ...decision, application })
      expect(await repository.find(decision)).toEqual({
        ...decision,
        application
      })
    })

    it('replaces the application a site had from the same request', async ({
      overseasSiteMatchDecisionsRepository
    }) => {
      const repository = overseasSiteMatchDecisionsRepository()
      const key = uniqueKey()
      await repository.recordApplication(key, buildPendingApplication())
      /** @type {Application} */
      const applied = {
        ...buildPendingApplication(),
        status: 'applied',
        pairs: [{ from: '101', to: '001', outcome: 'changed', years: [2027] }]
      }

      await repository.recordApplication(key, applied)

      expect(await repository.find(key)).toEqual({
        ...key,
        application: applied
      })
    })

    it('keeps the applications of earlier requests, oldest first, each as it last stood', async ({
      overseasSiteMatchDecisionsRepository
    }) => {
      const repository = overseasSiteMatchDecisionsRepository()
      const key = uniqueKey()
      const firstSent = buildPendingApplication({ requestId: 'request-1' })
      /** @type {Application} */
      const firstApplied = {
        ...firstSent,
        status: 'applied',
        pairs: [{ from: '101', to: '001', outcome: 'corrected', years: [2027] }]
      }
      /** @type {Application} */
      const second = {
        ...buildPendingApplication({ requestId: 'request-2' }),
        status: 'refused',
        problems: [{ code: 'ors_id_taken' }]
      }
      const third = buildPendingApplication({
        requestId: 'request-3',
        moves: [{ copy: uniqueCopy(), from: '001', to: null, picked: '102' }]
      })
      for (const application of [firstSent, firstApplied, second]) {
        await repository.recordApplication(key, application)
      }

      const record = await repository.recordApplication(key, third)

      expect(record).toEqual({
        ...key,
        application: third,
        earlierApplications: [firstApplied, second]
      })
      expect(await repository.find(key)).toEqual(record)
    })

    it("keeps the earlier applications when a person's decision is removed", async ({
      overseasSiteMatchDecisionsRepository
    }) => {
      const repository = overseasSiteMatchDecisionsRepository()
      const decision = uniqueDecision()
      await repository.create(decision)
      const first = buildPendingApplication({ requestId: 'request-1' })
      const second = buildPendingApplication({ requestId: 'request-2' })
      await repository.recordApplication(keyOf(decision), first)
      await repository.recordApplication(keyOf(decision), second)
      const applications = { application: second, earlierApplications: [first] }
      expect(await repository.find(decision)).toEqual({
        ...decision,
        ...applications
      })

      await repository.remove(decision)

      expect(await repository.find(decision)).toEqual({
        ...keyOf(decision),
        ...applications
      })
    })

    it('hands back a copy that changing does not change the store', async ({
      overseasSiteMatchDecisionsRepository
    }) => {
      const repository = overseasSiteMatchDecisionsRepository()
      const key = uniqueKey()
      const application = buildPendingApplication()

      const record = await repository.recordApplication(key, application)
      assert(record.application)
      record.application.moves.length = 0

      expect(await repository.find(key)).toEqual({ ...key, application })
    })

    it('lists a site no person decided among the decisions, in order', async ({
      overseasSiteMatchDecisionsRepository
    }) => {
      const repository = overseasSiteMatchDecisionsRepository()
      const decision = uniqueDecision({ orsId: '002' })
      const key = { ...keyOf(decision), orsId: '001' }
      const application = buildPendingApplication()
      await repository.create(decision)
      await repository.recordApplication(key, application)

      const listed = (await repository.list()).filter(
        ({ registrationNumber }) =>
          registrationNumber === decision.registrationNumber
      )

      expect(listed).toEqual([{ ...key, application }, decision])
    })

    it('gives a site no person decided a decision, keeping its application', async ({
      overseasSiteMatchDecisionsRepository
    }) => {
      const repository = overseasSiteMatchDecisionsRepository()
      const decision = uniqueDecision()
      const application = buildPendingApplication()
      await repository.recordApplication(keyOf(decision), application)

      const result = await repository.create(decision)

      expect(result).toEqual({ outcome: 'created' })
      expect(await repository.find(decision)).toEqual({
        ...decision,
        application
      })
    })

    it('refuses a decision on a copy another decision holds, keeping the application alone', async ({
      overseasSiteMatchDecisionsRepository
    }) => {
      const repository = overseasSiteMatchDecisionsRepository()
      const holder = uniqueDecision()
      await repository.create(holder)
      const key = uniqueKey()
      const application = buildPendingApplication()
      await repository.recordApplication(key, application)

      const result = await repository.create(
        buildOverseasSiteMatchDecision({
          ...key,
          counterpart: holder.counterpart
        })
      )

      expect(result).toEqual({ outcome: 'counterpart-already-chosen' })
      expect(await repository.find(key)).toEqual({ ...key, application })
    })

    it('changes nothing for a site no person decided', async ({
      overseasSiteMatchDecisionsRepository
    }) => {
      const repository = overseasSiteMatchDecisionsRepository()
      const key = uniqueKey()
      const application = buildPendingApplication()
      await repository.recordApplication(key, application)

      const result = await repository.change(key, {
        reason: 'A reason',
        decidedBy: { id: 'user-3', email: 'other@example.com' },
        decidedAt: new Date('2026-12-15T10:00:00.000Z')
      })

      expect(result).toEqual({ outcome: 'no-decision' })
      expect(await repository.find(key)).toEqual({ ...key, application })
    })

    it('keeps the application when a person changes the decision', async ({
      overseasSiteMatchDecisionsRepository
    }) => {
      const repository = overseasSiteMatchDecisionsRepository()
      const decision = uniqueDecision()
      await repository.create(decision)
      const application = buildPendingApplication()
      await repository.recordApplication(keyOf(decision), application)
      const change = {
        reason: 'A reason',
        decidedBy: { id: 'user-3', email: 'other@example.com' },
        decidedAt: new Date('2026-12-15T10:00:00.000Z')
      }

      const result = await repository.change(decision, change)

      expect(result).toEqual({
        outcome: 'changed',
        decision: { ...decision, ...change, application }
      })
    })

    it("removes a person's decision and keeps the application", async ({
      overseasSiteMatchDecisionsRepository
    }) => {
      const repository = overseasSiteMatchDecisionsRepository()
      const decision = uniqueDecision()
      await repository.create(decision)
      const application = buildPendingApplication()
      await repository.recordApplication(keyOf(decision), application)

      const result = await repository.remove(decision)

      expect(result).toEqual({ removed: true })
      expect(await repository.find(decision)).toEqual({
        ...keyOf(decision),
        application
      })
    })

    it('says nothing was removed for a site no person decided, keeping its record', async ({
      overseasSiteMatchDecisionsRepository
    }) => {
      const repository = overseasSiteMatchDecisionsRepository()
      const key = uniqueKey()
      const application = buildPendingApplication()
      await repository.recordApplication(key, application)

      expect(await repository.remove(key)).toEqual({ removed: false })
      expect(await repository.find(key)).toEqual({ ...key, application })
    })
  })
}
