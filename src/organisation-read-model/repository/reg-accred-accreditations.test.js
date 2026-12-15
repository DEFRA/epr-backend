import { tracing } from '@defra/hapi-tracing'
import Hapi from '@hapi/hapi'
import { delay, http, HttpResponse } from 'msw'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { toYear } from '#common/helpers/dates/year.js'
import { getTracingHeaderName } from '#common/helpers/request-tracing.js'
import { toOrganisationNumber } from '#domain/organisations/numbers.js'
import { setupMsw } from '#vite/setup-msw.js'

import { expectedSignature } from '#common/helpers/reg-accred-api-test-helpers.js'

import { createRegAccredAccreditationsLoader } from './reg-accred-accreditations.js'

const config = {
  baseUrl: 'https://reg-accred.test',
  clientId: 'epr-ReEx-Client',
  sharedSecret: 'secret',
  accreditationsPageSize: 100
}

const ACCREDITATIONS_URL = `${config.baseUrl}/v1/accreditations`

const mswServer = setupMsw()

/** A reprocessor accreditation as Reg Accred serves it. */
const validItem = {
  organisationNumber: 990001,
  registrationNumber: 'R26ER9900010001PA',
  accreditationNumber: 'A27ER9900010001PA',
  accreditationYear: 2027,
  material: 'Paper',
  wasteProcessingType: 'reprocessor',
  statusHistory: [
    {
      status: 'approved',
      effectiveFromDate: '2027-01-01',
      recordedAt: '2026-11-19T09:48:05.144Z'
    }
  ],
  statusTimeline: [
    {
      status: 'approved',
      effectiveFromDate: '2027-01-01'
    }
  ],
  tonnageBand: 'up_to_5000'
}

/** An exporter accreditation as Reg Accred serves it, before its sites. */
const exporterItem = {
  ...validItem,
  registrationNumber: 'R26EX9900010002PA',
  accreditationNumber: 'A27EX9900010002PA',
  wasteProcessingType: 'exporter'
}

/**
 * An overseas site on an accreditation as Reg Accred serves it, approved from
 * the start of 2027.
 *
 * @param {{ siteId?: number, orsId?: string | null, statusTimeline?: object[] | null }} site
 */
const accreditedSite = ({
  siteId = 4817,
  orsId = '001',
  statusTimeline = [
    {
      status: 'approved',
      effectiveFromDate: '2027-01-01'
    }
  ]
}) => ({
  siteId,
  orsId,
  siteName: 'Papeterie du Nord',
  formattedAddress: '1 Rue du Port, Calais, France',
  address: { line1: '1 Rue du Port', town: 'Calais', country: 'France' },
  operationCodes: ['R3'],
  isEu: true,
  isOecd: true,
  statusHistory: [
    {
      status: 'approved',
      effectiveFromDate: '2027-01-01',
      recordedAt: '2026-11-19T09:48:05.144Z'
    }
  ],
  statusTimeline,
  interimSites: []
})

/** The query of the first page of a search for 2027 accreditations. */
const firstPage = { year: '2027', pageNumber: '1', limit: '100' }

/**
 * Serves `GET /v1/accreditations` with `items` on one page, recording each
 * request.
 *
 * @param {unknown[]} [items]
 * @param {{ totalItems?: number }} [page]
 * @returns {Request[]} the requests received
 */
const serveAccreditations = (
  items = [],
  { totalItems = items.length } = {}
) => {
  /** @type {Request[]} */
  const received = []
  mswServer.use(
    http.get(ACCREDITATIONS_URL, ({ request }) => {
      received.push(request)
      return HttpResponse.json({ pageNumber: 1, limit: 100, totalItems, items })
    })
  )
  return received
}

/** @param {number} index */
const accreditationNumberAt = (index) =>
  `A27ER99000${String(index).padStart(3, '0')}0000PA`

/**
 * Serves `GET /v1/accreditations` with `total` reprocessor accreditations,
 * paged by the `pageNumber` and `limit` asked for, recording each request.
 *
 * @param {number} total
 * @returns {Request[]} the requests received
 */
const servePagedAccreditations = (total) => {
  /** @type {Request[]} */
  const received = []
  mswServer.use(
    http.get(ACCREDITATIONS_URL, ({ request }) => {
      received.push(request)
      const { searchParams } = new URL(request.url)
      const pageNumber = Number(searchParams.get('pageNumber'))
      const limit = Number(searchParams.get('limit'))
      const first = (pageNumber - 1) * limit
      return HttpResponse.json({
        pageNumber,
        limit,
        totalItems: total,
        items: Array.from(
          { length: Math.max(0, Math.min(limit, total - first)) },
          (_, offset) => ({
            organisationNumber: 990001,
            registrationNumber: 'R26ER9900010000PA',
            accreditationNumber: accreditationNumberAt(first + offset),
            accreditationYear: 2027,
            material: 'Paper',
            wasteProcessingType: 'reprocessor',
            statusHistory: [
              {
                status: 'approved',
                effectiveFromDate: '2027-01-01',
                recordedAt: '2026-11-19T09:48:05.144Z'
              }
            ],
            statusTimeline: [
              {
                status: 'approved',
                effectiveFromDate: '2027-01-01'
              }
            ],
            tonnageBand: 'up_to_500'
          })
        )
      })
    })
  )
  return received
}

/**
 * Loads 2027 accreditations.
 *
 * @param {string} [organisationNumber]
 * @param {{ onDrop?: (message: string) => void, timeoutMs?: number }} [options]
 */
const loadFor = (organisationNumber, { onDrop = () => {}, timeoutMs } = {}) =>
  createRegAccredAccreditationsLoader(config, { onDrop, timeoutMs })(
    toYear(2027),
    organisationNumber === undefined
      ? undefined
      : toOrganisationNumber(organisationNumber)
  )

describe('createRegAccredAccreditationsLoader', () => {
  it("serves an organisation's 2027 accreditations from Reg Accred as external accreditations", async () => {
    serveAccreditations([
      {
        organisationNumber: 990001,
        registrationNumber: 'R26EX9900010002PA',
        accreditationNumber: 'A27EX9900010002PA',
        accreditationYear: 2027,
        material: 'Paper',
        wasteProcessingType: 'exporter',
        statusHistory: [
          {
            status: 'approved',
            effectiveFromDate: '2027-01-01',
            recordedAt: '2026-11-19T09:48:05.144Z'
          }
        ],
        statusTimeline: [
          {
            status: 'approved',
            effectiveFromDate: '2027-01-01'
          }
        ],
        tonnageBand: 'up_to_5000'
      }
    ])

    const accreditations = await loadFor('990001')

    expect(accreditations).toStrictEqual([
      {
        organisationNumber: '990001',
        registrationNumber: 'R26EX9900010002PA',
        year: 2027,
        accreditationNumber: 'A27EX9900010002PA',
        prnIssuance: { tonnageBand: 'up_to_5000' },
        status: {
          current: 'approved',
          lastUpdatedAt: '2026-11-19T09:48:05.144Z',
          timeline: [{ status: 'approved', at: '2027-01-01T00:00:00.000Z' }]
        }
      }
    ])
  })

  it("builds the timeline oldest first from Reg Accred's status timeline, each status from the start of the day it takes effect", async () => {
    serveAccreditations([
      {
        ...validItem,
        statusTimeline: [
          {
            status: 'approved',
            effectiveFromDate: '2027-04-01'
          },
          {
            status: 'approved',
            effectiveFromDate: '2027-01-01'
          },
          {
            status: 'suspended',
            effectiveFromDate: '2027-03-01'
          }
        ]
      }
    ])

    const [accreditation] = await loadFor('990001')

    expect(accreditation.status.timeline).toStrictEqual([
      { status: 'approved', at: '2027-01-01T00:00:00.000Z' },
      { status: 'suspended', at: '2027-03-01T00:00:00.000Z' },
      { status: 'approved', at: '2027-04-01T00:00:00.000Z' }
    ])
  })

  it.for([
    {
      recordedAt: '2026-10-01T00:00:00Z',
      lastUpdatedAt: '2026-10-01T00:00:00.000Z'
    },
    {
      recordedAt: '2026-10-13T12:24:41.11Z',
      lastUpdatedAt: '2026-10-13T12:24:41.110Z'
    }
  ])(
    'serves $recordedAt, when the latest status was recorded, as last updated at $lastUpdatedAt',
    async ({ recordedAt, lastUpdatedAt }) => {
      serveAccreditations([
        { ...validItem, statusHistory: [{ status: 'approved', recordedAt }] }
      ])

      const [accreditation] = await loadFor('990001')

      expect(accreditation.status.lastUpdatedAt).toBe(lastUpdatedAt)
    }
  )

  it('serves the latest change in the status history as last updated, whatever order it is served in', async () => {
    serveAccreditations([
      {
        ...validItem,
        statusHistory: [
          { status: 'approved', recordedAt: '2026-11-19T09:48:05.144Z' },
          { status: 'suspended', recordedAt: '2027-02-20T14:00:00.000Z' },
          { status: 'created', recordedAt: '2026-10-01T08:00:00.000Z' }
        ]
      }
    ])

    const [accreditation] = await loadFor('990001')

    expect(accreditation.status.lastUpdatedAt).toBe('2027-02-20T14:00:00.000Z')
  })

  it('ignores a change to a status the read model does not know when serving last updated', async () => {
    serveAccreditations([
      {
        ...validItem,
        statusHistory: [
          { status: 'approved', recordedAt: '2026-11-19T09:48:05.144Z' },
          { status: 'withdrawn', recordedAt: '2027-02-20T14:00:00.000Z' },
          { recordedAt: '2027-03-01T14:00:00.000Z' }
        ]
      }
    ])

    const [accreditation] = await loadFor('990001')

    expect(accreditation.status.lastUpdatedAt).toBe('2026-11-19T09:48:05.144Z')
  })

  describe('the current status', () => {
    const timelineItem = {
      ...validItem,
      statusTimeline: [
        {
          status: 'approved',
          effectiveFromDate: '2027-04-01'
        },
        {
          status: 'suspended',
          effectiveFromDate: '2027-03-01'
        },
        {
          status: 'approved',
          effectiveFromDate: '2027-01-01'
        }
      ]
    }

    afterEach(() => {
      vi.useRealTimers()
    })

    it.for([
      {
        today: '2026-12-11',
        current: 'approved',
        when: 'before the timeline starts, is its first status'
      },
      {
        today: '2027-02-28',
        current: 'approved',
        when: 'is the status in effect'
      },
      {
        today: '2027-03-01',
        current: 'suspended',
        when: 'is the status taking effect that day'
      },
      {
        today: '2027-03-15',
        current: 'suspended',
        when: 'is the status in effect later on'
      },
      {
        today: '2027-07-01',
        current: 'approved',
        when: 'after the timeline ends, is its last status'
      }
    ])('on $today $when', async ({ today, current }) => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date(today) })
      serveAccreditations([timelineItem])

      const [accreditation] = await loadFor('990001')

      expect(accreditation.status.current).toBe(current)
    })
  })

  it('trims and upper-cases the registration and accreditation numbers', async () => {
    serveAccreditations([
      {
        ...validItem,
        registrationNumber: ' r26er9900010001pa ',
        accreditationNumber: ' a27er9900010001pa '
      }
    ])

    const [accreditation] = await loadFor('990001')

    expect(accreditation).toMatchObject({
      registrationNumber: 'R26ER9900010001PA',
      accreditationNumber: 'A27ER9900010001PA'
    })
  })

  it.for([
    {
      field: 'statusTimeline[1].status',
      item: {
        statusTimeline: [
          { status: 'approved', effectiveFromDate: '2027-01-01' },
          { status: 'withdrawn', effectiveFromDate: '2027-02-01' }
        ]
      }
    },
    {
      field: 'statusTimeline[0].effectiveFromDate',
      item: {
        statusTimeline: [
          { status: 'approved', effectiveFromDate: '2027-02-30' }
        ]
      }
    },
    { field: 'statusTimeline', item: { statusTimeline: undefined } },
    { field: 'statusTimeline', item: { statusTimeline: [] } },
    { field: 'statusHistory', item: { statusHistory: undefined } },
    { field: 'statusHistory', item: { statusHistory: [] } },
    {
      field: 'statusHistory',
      item: {
        statusHistory: [
          { status: 'created', recordedAt: '2026-10-01T08:00:00.000Z' },
          { status: 'withdrawn', recordedAt: '2026-11-19T09:48:05.144Z' }
        ]
      }
    },
    {
      field: 'statusHistory[0].recordedAt',
      item: {
        statusHistory: [{ status: 'approved', recordedAt: 'yesterday' }]
      }
    },
    { field: 'tonnageBand', item: { tonnageBand: 'up_to_a_lot' } },
    { field: 'registrationNumber', item: { registrationNumber: null } },
    { field: 'accreditationNumber', item: { accreditationNumber: null } },
    { field: 'accreditationYear', item: { accreditationYear: 2026 } },
    { field: 'accreditationYear', item: { accreditationYear: 2028 } }
  ])(
    'drops and reports an accreditation with an invalid $field',
    async ({ field, item }) => {
      serveAccreditations([
        { ...validItem, accreditationNumber: 'A27ER9900010002PA' },
        { ...validItem, accreditationNumber: 'A27ER9900010003PA', ...item }
      ])
      /** @type {string[]} */
      const dropped = []

      const accreditations = await loadFor('990001', {
        onDrop: (message) => dropped.push(message)
      })

      expect(
        accreditations.map(({ accreditationNumber }) => accreditationNumber)
      ).toStrictEqual(['A27ER9900010002PA'])
      expect(dropped).toHaveLength(1)
      expect(dropped[0]).toContain(`"${field}"`)
    }
  )

  it('reports an accreditation with no number as one with no number', async () => {
    const { accreditationNumber: _, ...withNoNumber } = validItem
    serveAccreditations([withNoNumber])
    /** @type {string[]} */
    const dropped = []

    await loadFor('990001', { onDrop: (message) => dropped.push(message) })

    expect(dropped).toStrictEqual([
      'Reg Accred accreditation with no number is invalid: "accreditationNumber" is required'
    ])
  })

  it('reports an accreditation for another year as not for the year asked for', async () => {
    serveAccreditations([{ ...validItem, accreditationYear: 2028 }])
    /** @type {string[]} */
    const dropped = []

    await loadFor('990001', { onDrop: (message) => dropped.push(message) })

    expect(dropped).toStrictEqual([
      `Reg Accred accreditation ${validItem.accreditationNumber} is invalid: "accreditationYear" must be 2027`
    ])
  })

  it('drops and reports an item that is not an accreditation', async () => {
    serveAccreditations([null, validItem])
    /** @type {string[]} */
    const dropped = []

    const accreditations = await loadFor('990001', {
      onDrop: (message) => dropped.push(message)
    })

    expect(
      accreditations.map(({ accreditationNumber }) => accreditationNumber)
    ).toStrictEqual([validItem.accreditationNumber])
    expect(dropped).toStrictEqual([
      'Reg Accred accreditation with no number is invalid: "value" must be of type object'
    ])
  })

  describe("an exporter accreditation's overseas sites", () => {
    /** The name and country every site `accreditedSite` builds is served with. */
    const servedName = { name: 'Papeterie du Nord', country: 'France' }

    it('serves each site by its ORS ID, approved on the first day of its first approved period', async () => {
      serveAccreditations([
        {
          ...exporterItem,
          overseasSites: [
            accreditedSite({
              orsId: '003',
              statusTimeline: [
                { status: 'approved', effectiveFromDate: '2027-02-01' },
                { status: 'suspended', effectiveFromDate: '2027-03-01' },
                { status: 'approved', effectiveFromDate: '2027-04-01' }
              ]
            }),
            accreditedSite({
              orsId: '011',
              statusTimeline: [
                { status: 'approved', effectiveFromDate: '2027-01-01' }
              ]
            })
          ]
        }
      ])

      const [accreditation] = await loadFor('990001')

      expect(accreditation.overseasSites).toStrictEqual({
        '003': { ...servedName, status: 'approved', approvedOn: '2027-02-01' },
        '011': { ...servedName, status: 'approved', approvedOn: '2027-01-01' }
      })
    })

    it('serves a site that has never been approved as pending', async () => {
      serveAccreditations([
        {
          ...exporterItem,
          overseasSites: [
            accreditedSite({
              orsId: '003',
              statusTimeline: [
                { status: 'withdrawn', effectiveFromDate: '2027-01-01' }
              ]
            })
          ]
        }
      ])

      const [accreditation] = await loadFor('990001')

      expect(accreditation.overseasSites).toStrictEqual({
        '003': { ...servedName, status: 'pending' }
      })
    })

    it('serves no sites for an exporter Reg Accred serves with none', async () => {
      serveAccreditations([{ ...exporterItem, overseasSites: [] }])

      const [accreditation] = await loadFor('990001')

      expect(accreditation.overseasSites).toStrictEqual({})
    })

    it('serves no overseas sites property for an accreditation Reg Accred serves without one', async () => {
      serveAccreditations([exporterItem, validItem])

      const accreditations = await loadFor('990001')

      expect(
        accreditations.map((accreditation) => 'overseasSites' in accreditation)
      ).toStrictEqual([false, false])
    })

    it('serves a site Reg Accred serves without a site id', async () => {
      serveAccreditations([
        {
          ...exporterItem,
          overseasSites: [{ ...accreditedSite({}), siteId: undefined }]
        }
      ])

      const [accreditation] = await loadFor('990001')

      expect(accreditation.overseasSites).toStrictEqual({
        '001': { ...servedName, status: 'approved', approvedOn: '2027-01-01' }
      })
    })

    it('leaves out a site that has no ORS ID yet, without reporting it', async () => {
      serveAccreditations([
        {
          ...exporterItem,
          overseasSites: [
            accreditedSite({ orsId: '001' }),
            accreditedSite({ siteId: 5203, orsId: null })
          ]
        }
      ])
      /** @type {string[]} */
      const dropped = []

      const [accreditation] = await loadFor('990001', {
        onDrop: (message) => dropped.push(message)
      })

      expect(Object.keys(accreditation.overseasSites ?? {})).toStrictEqual([
        '001'
      ])
      expect(dropped).toStrictEqual([])
    })

    it.for([
      { field: 'orsId', site: { orsId: '3' } },
      { field: 'orsId', site: { orsId: '0003' } },
      { field: 'statusTimeline', site: { statusTimeline: null } },
      { field: 'statusTimeline', site: { statusTimeline: [] } },
      {
        field: 'statusTimeline[0].status',
        site: {
          statusTimeline: [
            { status: 'paused', effectiveFromDate: '2027-01-01' }
          ]
        }
      },
      {
        field: 'statusTimeline[0].effectiveFromDate',
        site: {
          statusTimeline: [
            { status: 'approved', effectiveFromDate: '2027-02-30' }
          ]
        }
      }
    ])(
      'drops and reports a site with an invalid $field, keeping the accreditation and its other sites',
      async ({ field, site }) => {
        serveAccreditations([
          {
            ...exporterItem,
            overseasSites: [
              accreditedSite({ orsId: '001' }),
              { ...accreditedSite({ siteId: 5203, orsId: '002' }), ...site }
            ]
          }
        ])
        /** @type {string[]} */
        const dropped = []

        const [accreditation] = await loadFor('990001', {
          onDrop: (message) => dropped.push(message)
        })

        expect(Object.keys(accreditation.overseasSites ?? {})).toStrictEqual([
          '001'
        ])
        expect(dropped).toHaveLength(1)
        expect(dropped[0]).toContain(
          `Reg Accred accreditation ${exporterItem.accreditationNumber} overseas site 5203 is invalid`
        )
        expect(dropped[0]).toContain(`"${field}"`)
      }
    )

    it('reports a site that is not a site as one with no id', async () => {
      serveAccreditations([
        { ...exporterItem, overseasSites: [null, accreditedSite({})] }
      ])
      /** @type {string[]} */
      const dropped = []

      const [accreditation] = await loadFor('990001', {
        onDrop: (message) => dropped.push(message)
      })

      expect(Object.keys(accreditation.overseasSites ?? {})).toStrictEqual([
        '001'
      ])
      expect(dropped).toStrictEqual([
        `Reg Accred accreditation ${exporterItem.accreditationNumber} overseas site with no id is invalid: "value" must be of type object`
      ])
    })

    it.for([
      { served: 'no address', address: undefined },
      { served: 'a null address', address: null },
      { served: 'an address that is not an object', address: 'France' },
      {
        served: 'an address with no country',
        address: { line1: '1 Rue du Port' }
      },
      { served: 'a null country', address: { country: null } },
      { served: 'an empty country', address: { country: '' } },
      { served: 'a country that is not text', address: { country: 250 } }
    ])(
      'serves a site served with $served by its name and approval, with no country, reporting nothing',
      async ({ address }) => {
        serveAccreditations([
          {
            ...exporterItem,
            overseasSites: [{ ...accreditedSite({}), address }]
          }
        ])
        /** @type {string[]} */
        const dropped = []

        const [accreditation] = await loadFor('990001', {
          onDrop: (message) => dropped.push(message)
        })

        expect(accreditation.overseasSites).toStrictEqual({
          '001': {
            name: 'Papeterie du Nord',
            status: 'approved',
            approvedOn: '2027-01-01'
          }
        })
        expect(dropped).toStrictEqual([])
      }
    )

    it.for([
      { served: 'no name', siteName: undefined },
      { served: 'a null name', siteName: null },
      { served: 'an empty name', siteName: '' },
      { served: 'a name that is not text', siteName: 42 }
    ])(
      'serves a site served with $served by its country and approval, with no name, reporting nothing',
      async ({ siteName }) => {
        serveAccreditations([
          {
            ...exporterItem,
            overseasSites: [{ ...accreditedSite({}), siteName }]
          }
        ])
        /** @type {string[]} */
        const dropped = []

        const [accreditation] = await loadFor('990001', {
          onDrop: (message) => dropped.push(message)
        })

        expect(accreditation.overseasSites).toStrictEqual({
          '001': {
            country: 'France',
            status: 'approved',
            approvedOn: '2027-01-01'
          }
        })
        expect(dropped).toStrictEqual([])
      }
    )

    it('keeps the last of the sites sharing an ORS ID, and reports the ORS ID', async () => {
      serveAccreditations([
        {
          ...exporterItem,
          overseasSites: [
            accreditedSite({ siteId: 4817, orsId: '002' }),
            accreditedSite({
              siteId: 5203,
              orsId: '002',
              statusTimeline: [
                { status: 'approved', effectiveFromDate: '2027-03-01' }
              ]
            })
          ]
        }
      ])
      /** @type {string[]} */
      const dropped = []

      const [accreditation] = await loadFor('990001', {
        onDrop: (message) => dropped.push(message)
      })

      expect(accreditation.overseasSites).toStrictEqual({
        '002': { ...servedName, status: 'approved', approvedOn: '2027-03-01' }
      })
      expect(dropped).toStrictEqual([
        `Reg Accred accreditation ${exporterItem.accreditationNumber} ORS ID 002 is shared by more than one overseas site, so only the last is kept`
      ])
    })

    it('drops and reports an accreditation whose overseas sites are not a list', async () => {
      serveAccreditations([{ ...exporterItem, overseasSites: {} }])
      /** @type {string[]} */
      const dropped = []

      const accreditations = await loadFor('990001', {
        onDrop: (message) => dropped.push(message)
      })

      expect(accreditations).toStrictEqual([])
      expect(dropped[0]).toContain('"overseasSites"')
    })
  })

  it("asks for the organisation's 2027 accreditations", async () => {
    const received = serveAccreditations()

    await loadFor('990001')

    expect(
      received.map(({ url }) => Object.fromEntries(new URL(url).searchParams))
    ).toStrictEqual([{ ...firstPage, organisationNumber: '990001' }])
  })

  it("asks for every organisation's 2027 accreditations in one search when given no organisations", async () => {
    const received = serveAccreditations()

    await loadFor()

    expect(
      received.map(({ url }) => Object.fromEntries(new URL(url).searchParams))
    ).toStrictEqual([firstPage])
  })

  it.for([
    { description: "an organisation's", organisationNumber: '990001' },
    { description: "every organisation's", organisationNumber: undefined }
  ])(
    'reads every page of $description accreditations, as many at a time as configured',
    async ({ organisationNumber }) => {
      const received = servePagedAccreditations(250)

      const accreditations = await loadFor(organisationNumber)

      expect(
        accreditations.map(({ accreditationNumber }) => accreditationNumber)
      ).toStrictEqual(
        Array.from({ length: 250 }, (_, index) => accreditationNumberAt(index))
      )
      expect(
        received.map(({ url }) => {
          const { pageNumber, limit } = Object.fromEntries(
            new URL(url).searchParams
          )
          return { pageNumber, limit }
        })
      ).toStrictEqual([
        { pageNumber: '1', limit: '100' },
        { pageNumber: '2', limit: '100' },
        { pageNumber: '3', limit: '100' }
      ])
    }
  )

  it('stops at an empty page, even short of the total it was told of', async () => {
    const received = serveAccreditations([], { totalItems: 5 })

    const accreditations = await loadFor('990001')

    expect(accreditations).toStrictEqual([])
    expect(received).toHaveLength(1)
  })

  it('signs each request with the shared secret', async () => {
    const received = serveAccreditations()

    await loadFor('990001')

    const [{ headers }] = received
    expect(headers.get('x-cdp-client-id')).toBe('epr-ReEx-Client')
    expect(headers.get('x-cdp-auth-signature')).toBe(
      expectedSignature(headers, config.sharedSecret)
    )
    expect(headers.has('x-api-key')).toBe(false)
  })

  it('sends the trace id of the request it serves', async () => {
    const received = serveAccreditations()
    const tracingHeader = getTracingHeaderName()
    const server = Hapi.server()
    await server.register({
      plugin: tracing.plugin,
      options: { tracingHeader }
    })
    server.route({
      method: 'GET',
      path: '/',
      handler: async () => loadFor('990001')
    })

    await server.inject({
      method: 'GET',
      url: '/',
      headers: { [tracingHeader]: 'trace-abc-123' }
    })

    expect(received[0].headers.get(tracingHeader)).toBe('trace-abc-123')
  })

  it('fails when Reg Accred does', async () => {
    mswServer.use(
      http.get(ACCREDITATIONS_URL, () =>
        HttpResponse.json({ message: 'unavailable' }, { status: 503 })
      )
    )

    await expect(loadFor('990001')).rejects.toMatchObject({
      output: { statusCode: 503 }
    })
  })

  it('fails when Reg Accred takes longer than the timeout to serve a page', async () => {
    mswServer.use(
      http.get(ACCREDITATIONS_URL, async () => {
        await delay(1_000)
        return HttpResponse.json({
          pageNumber: 1,
          limit: 100,
          totalItems: 0,
          items: []
        })
      })
    )

    await expect(loadFor('990001', { timeoutMs: 20 })).rejects.toMatchObject({
      output: { statusCode: 500 },
      event: { reason: expect.stringContaining('type=TimeoutError') }
    })
  })

  it('times out each page request after 10 seconds by default', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout')
    serveAccreditations()

    await loadFor('990001')

    expect(timeout).toHaveBeenCalledWith(10_000)
    timeout.mockRestore()
  })
})
