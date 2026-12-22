import { describe, expect, it } from 'vitest'
import { HttpResponse } from 'msw'
import { StatusCodes } from 'http-status-codes'

import {
  toOrganisationNumber,
  toRegistrationNumber
} from '#domain/organisations/numbers.js'
import { asServiceMaintainerWrite } from '#test/inject-auth.js'
import { jsonApiBodyOf } from '#test/json-api-route-tests.js'
import { setupAuthContext } from '#vite/helpers/setup-auth-mocking.js'
import {
  ORGANISATION_NUMBER,
  REGISTRATION_NUMBER,
  correctionDocumentOf,
  createServerWithRecords,
  registrationServiceResult,
  serveOrsIds,
  serveRegistrationHolding
} from './ors-id-changes-test-helpers.js'

/** @import { Application } from '../repository/port.js' */
/** @import { TestServer } from '#test/create-test-server.js' */

/** @param {string} orsId */
const siteKey = (orsId) => ({
  organisationNumber: toOrganisationNumber(ORGANISATION_NUMBER),
  registrationNumber: toRegistrationNumber(REGISTRATION_NUMBER),
  orsId
})

/**
 * @param {number} siteId
 * @param {string} currentOrsId
 * @param {string | null} newOrsId
 */
const change = (siteId, currentOrsId, newOrsId) => ({
  copy: { year: 2027, applicationReference: 'APP-0001', siteId },
  currentOrsId,
  newOrsId
})

/**
 * @param {TestServer} server
 * @param {string} url
 * @param {string} type
 * @param {ReturnType<typeof change>[]} changes
 */
const send = (server, url, type, changes) =>
  server.inject({
    method: 'POST',
    url,
    headers: { 'content-type': 'application/vnd.api+json' },
    payload: correctionDocumentOf(type, {
      organisationNumber: ORGANISATION_NUMBER,
      registrationNumber: REGISTRATION_NUMBER,
      changes
    }),
    ...asServiceMaintainerWrite()
  })

/**
 * @param {TestServer} server
 * @param {ReturnType<typeof change>[]} changes
 */
const apply = (server, changes) =>
  send(server, '/ors-id-corrections', 'orsIdCorrections', changes)

/**
 * @param {TestServer} server
 * @param {ReturnType<typeof change>[]} changes
 */
const preview = (server, changes) =>
  send(
    server,
    '/ors-id-correction-previews',
    'orsIdCorrectionPreviews',
    changes
  )

/** @param {Awaited<ReturnType<typeof preview>>} response */
const previewedMoves = (response) =>
  jsonApiBodyOf(response).data.attributes.result.pairs.map(
    (/** @type {{ from: string, to: string }} */ { from, to }) => [from, to]
  )

describe('the new ORS ID of a site that gives up a 2026 one', () => {
  const mswServer = setupAuthContext().getServer()

  it('is not the ORS ID the site gives up, though it was the highest held', async () => {
    const registration = serveRegistrationHolding(mswServer, {
      '004': 'Old Works',
      '005': 'New Mill'
    })
    const { server } = await createServerWithRecords({
      orsIdsOf2026: ['004', '005']
    })

    const response = await apply(server, [change(5, '005', null)])

    expect(response.statusCode).toBe(StatusCodes.OK)
    expect(registration.sites()).toStrictEqual({
      '004': 'Old Works',
      '006': 'New Mill'
    })
  })

  it('is not one a 2026 site has that only re-ex holds', async () => {
    const registration = serveRegistrationHolding(mswServer, {
      '004': 'Old Works',
      '009': 'New Mill'
    })
    const { server } = await createServerWithRecords({
      orsIdsOf2026: ['004', '005', '009', '012']
    })

    await apply(server, [change(9, '009', null)])

    expect(registration.sites()).toStrictEqual({
      '004': 'Old Works',
      '013': 'New Mill'
    })
  })

  it('is not one another site gives up in the same request', async () => {
    const registration = serveRegistrationHolding(mswServer, {
      '003': 'New Mill',
      '008': 'Old Works',
      '009': 'Harbour Plastics'
    })
    const { server } = await createServerWithRecords({
      orsIdsOf2026: ['003', '008']
    })

    await apply(server, [change(3, '003', null), change(9, '009', '003')])

    expect(registration.sites()).toStrictEqual({
      '003': 'Harbour Plastics',
      '008': 'Old Works',
      '010': 'New Mill'
    })
  })

  it('is not one another site gave up in an earlier apply, nor one it was given', async () => {
    const registration = serveRegistrationHolding(mswServer, {
      '002': 'New Mill',
      '009': 'Harbour Plastics'
    })
    const { server, repository } = await createServerWithRecords({
      orsIdsOf2026: ['002', '003']
    })
    await repository.recordApplication(siteKey('003'), {
      status: 'applied',
      requestId: '0b7a5c1d-2e3f-4a5b-9c6d-7e8f9a0b1c2d',
      moves: [
        { copy: { year: 2027, siteId: 1 }, from: '011', to: '003' },
        { copy: { year: 2027, siteId: 2 }, from: '003', to: null }
      ],
      pairs: [
        { from: '011', to: '003', outcome: 'corrected', years: [2027] },
        { from: '003', to: '012', outcome: 'generated', years: [2027] }
      ],
      appliedBy: { id: 'person-0', email: 'earlier@example.com' },
      appliedAt: new Date('2026-12-22T15:40:00.000Z')
    })

    await apply(server, [change(2, '002', null)])

    expect(registration.sites()).toStrictEqual({
      '009': 'Harbour Plastics',
      '013': 'New Mill'
    })
  })

  it('is not one picked for an earlier request that was refused, though no site holds it now', async () => {
    const registration = serveRegistrationHolding(mswServer, {
      '005': 'New Mill'
    })
    const { server, repository } = await createServerWithRecords({
      orsIdsOf2026: ['005']
    })
    await repository.recordApplication(siteKey('005'), {
      status: 'refused',
      requestId: '0b7a5c1d-2e3f-4a5b-9c6d-7e8f9a0b1c2d',
      moves: [
        {
          copy: change(5, '005', null).copy,
          from: '005',
          to: null,
          picked: '006'
        }
      ],
      problems: [{ code: 'ors_id_taken', orsIds: ['006'] }],
      appliedBy: { id: 'person-0', email: 'earlier@example.com' },
      appliedAt: new Date('2026-12-22T15:40:00.000Z')
    })

    await apply(server, [change(5, '005', null)])

    expect(registration.sites()).toStrictEqual({ '007': 'New Mill' })
  })

  it('differs for each site that needs one', async () => {
    const registration = serveRegistrationHolding(mswServer, {
      '004': 'New Mill',
      '005': 'Lakeside Fibre'
    })
    const { server } = await createServerWithRecords({
      orsIdsOf2026: ['004', '005']
    })

    await apply(server, [change(5, '005', null), change(4, '004', null)])

    expect(registration.sites()).toStrictEqual({
      '006': 'New Mill',
      '007': 'Lakeside Fibre'
    })
  })

  it.for([
    { given: 'holds no 2026 site for the registration', orsIdsOf2026: [] },
    { given: 'does not hold the registration in 2026', orsIdsOf2026: null }
  ])(
    'is above every ORS ID the registration service holds, where re-ex $given',
    async ({ orsIdsOf2026 }) => {
      const registration = serveRegistrationHolding(mswServer, {
        '001': 'New Mill',
        '020': 'Old Works'
      })
      const { server } = await createServerWithRecords({ orsIdsOf2026 })

      await apply(server, [change(1, '001', null)])

      expect(registration.sites()).toStrictEqual({
        '020': 'Old Works',
        '021': 'New Mill'
      })
    }
  )

  it('takes no account of a malformed ORS ID the site gives up', async () => {
    const registration = serveRegistrationHolding(mswServer, {
      1000: 'New Mill',
      '002': 'Old Works'
    })
    const { server } = await createServerWithRecords({ orsIdsOf2026: ['002'] })

    await apply(server, [change(1, '1000', null)])

    expect(registration.sites()).toStrictEqual({
      '002': 'Old Works',
      '003': 'New Mill'
    })
  })

  it('is recorded on the site whose ORS ID is given up, and nowhere else', async () => {
    serveRegistrationHolding(mswServer, { '005': 'New Mill' })
    const { server, repository } = await createServerWithRecords({
      orsIdsOf2026: ['005']
    })

    await apply(server, [change(5, '005', null)])

    expect(await repository.list()).toStrictEqual([
      {
        ...siteKey('005'),
        application: expect.objectContaining({
          status: 'applied',
          moves: [
            {
              copy: change(5, '005', null).copy,
              from: '005',
              to: null,
              picked: '006'
            }
          ],
          pairs: [
            { from: '005', to: '006', outcome: 'corrected', years: [2027] }
          ]
        })
      }
    ])
  })

  it('is the one the preview showed', async () => {
    const registration = serveRegistrationHolding(mswServer, {
      '005': 'New Mill'
    })
    const { server } = await createServerWithRecords({
      orsIdsOf2026: ['005', '007']
    })
    const changes = [change(5, '005', null)]

    const previewed = previewedMoves(await preview(server, changes))
    await apply(server, changes)

    expect(previewed).toStrictEqual([['005', '008']])
    expect(registration.sites()).toStrictEqual({ '008': 'New Mill' })
  })

  it('refuses the changes when no ORS ID up to 999 is left, applying and recording nothing', async () => {
    const registration = serveRegistrationHolding(mswServer, {
      '001': 'New Mill'
    })
    const { server, repository } = await createServerWithRecords({
      orsIdsOf2026: ['001', '999']
    })

    const response = await apply(server, [change(1, '001', null)])

    expect(response.statusCode).toBe(StatusCodes.UNPROCESSABLE_ENTITY)
    expect(jsonApiBodyOf(response).errors).toStrictEqual([
      {
        status: '422',
        code: 'no-new-ors-id-left',
        title:
          'The registration has no unused ORS ID above the ones its sites have had'
      }
    ])
    expect(registration.sites()).toStrictEqual({ '001': 'New Mill' })
    expect(await repository.list()).toStrictEqual([])
  })

  it('leaves nothing recorded when the registration service refuses to say which it would give', async () => {
    serveRegistrationHolding(mswServer, { '004': 'Old Works', '005': 'A site' })
    const { server, repository } = await createServerWithRecords()

    const response = await apply(server, [
      change(5, '005', null),
      change(6, '006', '004')
    ])

    expect(response.statusCode).toBe(StatusCodes.UNPROCESSABLE_ENTITY)
    expect(await repository.list()).toStrictEqual([])
  })

  it('is left out of a request whose changes need none, which is sent without asking first', async () => {
    const requests = serveOrsIds(mswServer, () =>
      HttpResponse.json(registrationServiceResult)
    )
    const { server } = await createServerWithRecords()

    await apply(server, [change(2, '002', '004')])

    expect(requests).toHaveLength(1)
  })

  it('is given to a change left after an earlier apply, whose record stays beside the new one', async () => {
    const registration = serveRegistrationHolding(mswServer, {
      '004': 'Old Works',
      '005': 'New Mill'
    })
    const { server, repository } = await createServerWithRecords({
      orsIdsOf2026: ['004', '005']
    })
    /** @type {Application} */
    const appliedEarlier = {
      status: 'applied',
      requestId: '0b7a5c1d-2e3f-4a5b-9c6d-7e8f9a0b1c2d',
      moves: [{ copy: change(5, '005', null).copy, from: '005', to: null }],
      pairs: [{ from: '005', to: '005', outcome: 'generated', years: [2027] }],
      appliedBy: { id: 'person-0', email: 'earlier@example.com' },
      appliedAt: new Date('2026-12-22T15:40:00.000Z')
    }
    await repository.recordApplication(siteKey('005'), appliedEarlier)

    await apply(server, [change(5, '005', null)])

    expect(registration.sites()).toStrictEqual({
      '004': 'Old Works',
      '006': 'New Mill'
    })
    const listed = await server.inject({
      url: '/overseas-site-match-decisions',
      ...asServiceMaintainerWrite()
    })
    expect(jsonApiBodyOf(listed).data).toHaveLength(1)
    expect(jsonApiBodyOf(listed).data[0].attributes).toStrictEqual({
      ...siteKey('005'),
      application: {
        status: 'applied',
        requestId: expect.any(String),
        moves: [{ ...appliedEarlier.moves[0], picked: '006' }],
        pairs: [
          { from: '005', to: '006', outcome: 'corrected', years: [2027] }
        ],
        appliedBy: {
          id: expect.any(String),
          email: 'maintainer@example.com'
        },
        appliedAt: expect.any(String)
      },
      earlierApplications: [
        {
          ...appliedEarlier,
          appliedAt: appliedEarlier.appliedAt.toISOString()
        }
      ]
    })
  })

  describe('taken by another site before it is sent', () => {
    const changes = [change(5, '005', null)]

    const servedNewMill = async () => ({
      registration: serveRegistrationHolding(mswServer, { '005': 'New Mill' }),
      ...(await createServerWithRecords({ orsIdsOf2026: ['005'] }))
    })

    /**
     * @param {TestServer} server
     * @param {ReturnType<typeof serveRegistrationHolding>} registration
     */
    const expectPickedAgain = async (server, registration) => {
      expect(previewedMoves(await preview(server, changes))).toStrictEqual([
        ['005', '007']
      ])
      expect((await apply(server, changes)).statusCode).toBe(StatusCodes.OK)
      expect(registration.sites()).toStrictEqual({
        '006': 'Late Arrival',
        '007': 'New Mill'
      })
    }

    /** @param {Awaited<ReturnType<typeof apply>>} response */
    const expectRefusedAsTaken = (response) => {
      expect(response.statusCode).toBe(StatusCodes.UNPROCESSABLE_ENTITY)
      expect(jsonApiBodyOf(response).errors[0].detail).toBe(
        "ors_id_taken: '006' is held by an ORS that is not in this request. (006)"
      )
    }

    it('is refused by name, and picked again the next time', async () => {
      const { registration, server } = await servedNewMill()
      registration.beforeNextApply(() =>
        registration.add('006', 'Late Arrival')
      )

      const response = await apply(server, changes)

      expectRefusedAsTaken(response)
      await expectPickedAgain(server, registration)
    })

    it('is picked again though the refused request had been sent before with no known outcome', async () => {
      const { registration, server, repository } = await servedNewMill()
      await repository.recordApplication(siteKey('005'), {
        status: 'pending',
        requestId: '0b7a5c1d-2e3f-4a5b-9c6d-7e8f9a0b1c2d',
        moves: [
          { copy: changes[0].copy, from: '005', to: null, picked: '006' }
        ],
        appliedBy: { id: 'person-0', email: 'earlier@example.com' },
        appliedAt: new Date('2026-12-22T15:40:00.000Z')
      })
      registration.add('006', 'Late Arrival')

      const response = await apply(server, changes)

      expectRefusedAsTaken(response)
      await expectPickedAgain(server, registration)
    })
  })
})
