import { http, HttpResponse } from 'msw'
import { afterEach, beforeEach, describe, expect, vi } from 'vitest'

import { toYear } from '#common/helpers/dates/year.js'
import {
  toAccreditationNumber,
  toRegistrationNumber
} from '#domain/organisations/numbers.js'
import { config } from '#root/config.js'
import { createMongoOverseasSitesRepository } from '#overseas-sites/test-support.js'
import { createOrganisationBuilders } from '#repositories/organisations/contract/test-data.js'
import { it } from '#vite/fixtures/organisation-read-mongo.js'
import { setupMsw } from '#vite/setup-msw.js'
import { buildExternalAccreditationFor } from '#organisation-read-model/domain/test-data.js'
import {
  EXPORTER_NUMBER,
  REPROCESSOR_NUMBER,
  exporter,
  findOrganisation,
  overseasSites,
  reprocessor
} from './contract/organisation-read-test-helpers.js'
import { EXTERNAL_ACCREDITATIONS_COLLECTION_NAME } from '../external-accreditations/collection.js'
import { createMongoOrganisationReadRepository } from './mongodb-and-reg-accred-api.js'
import { RECEIVED_LOADS_FOR_EXPORT_2027 } from '#summary-logs/domain/table-schemas/exporter/received-loads-for-export.js'
import { STANDING } from '#organisation-read-model/domain/model.js'
import { ROW_OUTCOME } from '#summary-logs/domain/table-schemas/validation-pipeline.js'
import { classificationContextOf } from '#waste-balances/application/read-model-accreditations.js'

/** @import { MongoClient } from 'mongodb' */
/** @import { TypedLogger } from '#common/hapi-types.js' */
/** @import { Year } from '#common/helpers/dates/year.js' */
/** @import { Organisation as StoredOrganisation } from '#domain/organisations/model.js' */
/** @import { OrganisationReadRepositoryOptions } from './mongodb-and-reg-accred-api.js' */
/** @import { OrganisationReadRepository } from './port.js' */
/** @import { Organisation } from '#organisation-read-model/domain/model.js' */

const { buildOrganisation } = createOrganisationBuilders()

const regAccredApi = {
  baseUrl: 'https://reg-accred.test',
  clientId: 'epr-ReEx-Client',
  sharedSecret: 'secret',
  accreditationsPageSize: 100
}

const STORED_ACCREDITATION_NUMBER = 'A27ER5000560000AL'
const REG_ACCRED_ACCREDITATION_NUMBER = 'A27ER5000560001AL'

/** The query of the first page of a search for 2027 accreditations. */
const firstPage = { year: '2027', pageNumber: '1', limit: '100' }

/**
 * The name each source serves for a site, which differs from the name the
 * registration holds for it.
 *
 * @param {string} orsId
 */
const siteNameOf = (orsId) => `Accredited site ${orsId}`

const SITE_COUNTRY = 'France'

/**
 * An overseas site on an accreditation as Reg Accred serves it, with the
 * status from `effectiveFrom`.
 *
 * @param {number} siteId
 * @param {string} orsId
 * @param {string} effectiveFrom
 * @param {string} [status]
 */
const accreditedSite = (siteId, orsId, effectiveFrom, status = 'approved') => ({
  siteId,
  orsId,
  siteName: siteNameOf(orsId),
  formattedAddress: `1 Rue du Port, Calais, ${SITE_COUNTRY}`,
  address: { line1: '1 Rue du Port', town: 'Calais', country: SITE_COUNTRY },
  operationCodes: ['R3'],
  isEu: true,
  isOecd: true,
  statusHistory: [
    {
      status,
      effectiveFromDate: effectiveFrom,
      recordedAt: '2026-11-19T09:48:05.144Z'
    }
  ],
  statusTimeline: [
    {
      status,
      effectiveFromDate: effectiveFrom
    }
  ],
  interimSites: []
})

/** A 2027 summary log row for a load exported straight to its overseas site. */
const exportedLoad = {
  ROW_ID: 1000,
  DATE_RECEIVED_FOR_EXPORT: new Date('2027-02-03'),
  EWC_CODE: '03 03 08',
  DESCRIPTION_WASTE: 'Paper - other',
  WERE_PRN_OR_PERN_ISSUED_ON_THIS_WASTE: 'No',
  GROSS_WEIGHT: 100,
  TARE_WEIGHT: 5,
  PALLET_WEIGHT: 5,
  NET_WEIGHT: 90,
  BAILING_WIRE_PROTOCOL: 'No',
  HOW_DID_YOU_CALCULATE_RECYCLABLE_PROPORTION: 'AAIG percentage',
  WEIGHT_OF_NON_TARGET_MATERIALS: 10,
  RECYCLABLE_PROPORTION_PERCENTAGE: 0.8,
  TONNAGE_RECEIVED_FOR_EXPORT: 72,
  TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED: 60.5,
  DATE_OF_EXPORT: new Date('2027-02-10'),
  BASEL_EXPORT_CODE: 'B1010',
  CUSTOMS_CODES: 'HS123',
  CONTAINER_NUMBER: 'CONT001',
  DATE_RECEIVED_BY_OSR: new Date('2027-02-20'),
  DID_WASTE_PASS_THROUGH_AN_INTERIM_SITE: 'No'
}

const mswServer = setupMsw()

/**
 * Serves `GET /v1/accreditations` with one approved 2027 accreditation for
 * the reprocessor registration, or the given registration, of whichever
 * organisation is asked for, or of `organisationNumber` when none is.
 *
 * A search of every organisation's accreditations names no organisation, so
 * a test that makes one gives `organisationNumber`.
 *
 * @param {{
 *   registrationNumber?: string
 *   wasteProcessingType?: 'reprocessor' | 'exporter'
 *   organisationNumber?: string
 *   servedSites?: object[]
 * }} [registration] - `servedSites`, when given, are served as the accreditation's overseas sites
 * @returns {URL[]} the URLs requested
 */
const serveRegAccred = ({
  registrationNumber = REPROCESSOR_NUMBER,
  wasteProcessingType = 'reprocessor',
  organisationNumber,
  servedSites
} = {}) => {
  /** @type {URL[]} */
  const requested = []
  mswServer.use(
    http.get(`${regAccredApi.baseUrl}/v1/accreditations`, ({ request }) => {
      const url = new URL(request.url)
      requested.push(url)
      return HttpResponse.json({
        pageNumber: 1,
        limit: 20,
        totalItems: 1,
        items: [
          {
            organisationNumber: Number(
              url.searchParams.get('organisationNumber') ?? organisationNumber
            ),
            registrationNumber,
            accreditationNumber: REG_ACCRED_ACCREDITATION_NUMBER,
            accreditationYear: 2027,
            material: 'Paper',
            wasteProcessingType,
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
            tonnageBand: 'up_to_500',
            ...(servedSites && { overseasSites: servedSites })
          }
        ]
      })
    })
  )
  return requested
}

/**
 * @param {MongoClient} mongoClient
 * @param {OrganisationReadRepositoryOptions} [options]
 * @param {Pick<TypedLogger, 'warn'>} [logger]
 */
const repositoryWith = async (
  mongoClient,
  options,
  logger = { warn: () => {} }
) => {
  const database = mongoClient.db('epr-backend')
  return createMongoOrganisationReadRepository(
    database,
    options
  )({
    overseasSitesRepository: (
      await createMongoOverseasSitesRepository(database)
    )(),
    logger
  })
}

/**
 * Stores a reprocessor and a 2027 external accreditation for its
 * registration in the database.
 *
 * @param {import('#vite/fixtures/organisation-read-mongo.js').OrganisationReadRepositoryWith} organisationReadRepositoryWith
 */
const storeReprocessorWithExternalAccreditation = async (
  organisationReadRepositoryWith
) => {
  const stored = buildOrganisation({ registrations: [reprocessor()] })
  await organisationReadRepositoryWith({
    organisations: [stored],
    externalAccreditations: [
      buildExternalAccreditationFor(stored, {
        registrationNumber: toRegistrationNumber(REPROCESSOR_NUMBER)
      })
    ]
  })
  return stored
}

/**
 * @param {import('#organisation-read-model/domain/model.js').Organisation} organisation
 */
const accreditationNumber2027 = (organisation) =>
  organisation.registrations[REPROCESSOR_NUMBER].accreditations[toYear(2027)]
    ?.accreditationNumber

describe('loading external accreditations', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-03-10') })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  /**
   * The sites an exporter's accreditation is served with: '001' and '003'
   * approved, the second of which the registration lacks, and '004' never
   * approved.
   */
  const SERVED_SITES = [
    { orsId: '001', approvedOn: '2027-01-01' },
    { orsId: '003', approvedOn: '2027-02-01' },
    { orsId: '004' }
  ]

  /**
   * @typedef {{ orsId: string, approvedOn?: string, without?: 'name' | 'country' }} ServedSite
   *
   * @typedef {{
   *   source: string
   *   options: OrganisationReadRepositoryOptions | undefined
   *   hold: (
   *     mongoClient: MongoClient,
   *     stored: Pick<StoredOrganisation, 'organisationNumber'>,
   *     registrationNumber: string,
   *     sites: ServedSite[] | undefined
   *   ) => Promise<void>
   * }} AccreditationSource
   */

  /**
   * Each source of 2027 accreditations, and how it holds a registration's
   * accreditation served with `sites`, or with no list of sites at all.
   *
   * @type {AccreditationSource[]}
   */
  const SOURCES_2027 = [
    {
      source: 'the external-accreditations collection',
      options: undefined,
      hold: async (mongoClient, stored, registrationNumber, sites) => {
        await mongoClient
          .db('epr-backend')
          .collection(EXTERNAL_ACCREDITATIONS_COLLECTION_NAME)
          .insertOne({
            ...buildExternalAccreditationFor(stored, {
              registrationNumber: toRegistrationNumber(registrationNumber)
            }),
            ...(sites && {
              overseasSites: Object.fromEntries(
                sites.map(({ orsId, approvedOn, without }) => [
                  orsId,
                  {
                    ...(without !== 'name' && { name: siteNameOf(orsId) }),
                    ...(without !== 'country' && { country: SITE_COUNTRY }),
                    ...(approvedOn
                      ? { status: 'approved', approvedOn }
                      : { status: 'pending' })
                  }
                ])
              )
            })
          })
      }
    },
    {
      source: 'Reg Accred',
      options: { regAccredApi },
      hold: async (_mongoClient, _stored, registrationNumber, sites) => {
        serveRegAccred({
          registrationNumber,
          wasteProcessingType:
            registrationNumber === EXPORTER_NUMBER ? 'exporter' : 'reprocessor',
          servedSites: sites?.map(({ orsId, approvedOn, without }, index) => {
            const site = approvedOn
              ? accreditedSite(4817 + index, orsId, approvedOn)
              : accreditedSite(4817 + index, orsId, '2027-01-01', 'withdrawn')
            return {
              ...site,
              ...(without === 'name' && { siteName: null }),
              ...(without === 'country' && { address: null })
            }
          })
        })
      }
    }
  ]

  describe.for(SOURCES_2027)(
    "a 2027 accreditation's overseas sites from $source",
    (source) => {
      /**
       * The registration's accreditations by year, with its 2027 one served
       * with `sites`.
       *
       * @param {{
       *   mongoClient: MongoClient
       *   organisationReadRepositoryWith: import('#vite/fixtures/organisation-read-mongo.js').OrganisationReadRepositoryWith
       * }} fixtures
       * @param {string} registrationNumber
       * @param {ServedSite[] | undefined} sites
       * @param {Pick<TypedLogger, 'warn'>} [logger]
       */
      const registrationServedWith = async (
        { mongoClient, organisationReadRepositoryWith },
        registrationNumber,
        sites,
        logger
      ) => {
        const stored = buildOrganisation({
          registrations: [
            registrationNumber === EXPORTER_NUMBER ? exporter() : reprocessor()
          ]
        })
        await organisationReadRepositoryWith({
          organisations: [stored],
          overseasSites
        })
        await source.hold(mongoClient, stored, registrationNumber, sites)
        const repository = await repositoryWith(
          mongoClient,
          source.options,
          logger
        )
        const organisation = await findOrganisation(
          repository,
          stored.organisationNumber
        )
        return organisation.registrations[registrationNumber]
      }

      const accreditationsServedWith = async (
        fixtures,
        registrationNumber,
        sites,
        logger
      ) => {
        const registration = await registrationServedWith(
          fixtures,
          registrationNumber,
          sites,
          logger
        )
        return registration.accreditations
      }

      it("lists the sites served on an exporter's accreditation, including one the registration lacks, and none it does not serve", async ({
        mongoClient,
        organisationReadRepositoryWith
      }) => {
        const accreditations = await accreditationsServedWith(
          { mongoClient, organisationReadRepositoryWith },
          EXPORTER_NUMBER,
          SERVED_SITES
        )

        expect(accreditations[toYear(2027)]).toHaveProperty('overseasSites', {
          '001': {
            name: 'Accredited site 001',
            country: 'France',
            status: 'approved',
            approvedOn: '2027-01-01'
          },
          '003': {
            name: 'Accredited site 003',
            country: 'France',
            status: 'approved',
            approvedOn: '2027-02-01'
          },
          '004': {
            name: 'Accredited site 004',
            country: 'France',
            status: 'pending'
          }
        })
      })

      it('counts a row naming a site the registration lacks towards the waste balance', async ({
        mongoClient,
        organisationReadRepositoryWith
      }) => {
        const accreditations = await accreditationsServedWith(
          { mongoClient, organisationReadRepositoryWith },
          EXPORTER_NUMBER,
          SERVED_SITES
        )

        expect(
          RECEIVED_LOADS_FOR_EXPORT_2027.classifyForWasteBalance(
            { ...exportedLoad, OSR_ID: 3 },
            classificationContextOf({
              accreditation: accreditations[toYear(2027)]
            })
          )
        ).toMatchObject({ outcome: ROW_OUTCOME.INCLUDED })
      })

      it.for(
        /** @type {const} */ ([
          {
            without: 'name',
            listed: { country: SITE_COUNTRY }
          },
          {
            without: 'country',
            listed: { name: siteNameOf('003') }
          }
        ])
      )(
        'lists a site served with no $without, still approved, logging nothing, and counts a row naming it towards the waste balance',
        async (
          { without, listed },
          { mongoClient, organisationReadRepositoryWith }
        ) => {
          const warn = vi.fn()

          const accreditations = await accreditationsServedWith(
            { mongoClient, organisationReadRepositoryWith },
            EXPORTER_NUMBER,
            [{ orsId: '003', approvedOn: '2027-02-01', without }],
            { warn }
          )

          expect(accreditations[toYear(2027)]).toHaveProperty('overseasSites', {
            '003': { ...listed, status: 'approved', approvedOn: '2027-02-01' }
          })
          expect(warn).not.toHaveBeenCalled()
          expect(
            RECEIVED_LOADS_FOR_EXPORT_2027.classifyForWasteBalance(
              { ...exportedLoad, OSR_ID: 3 },
              classificationContextOf({
                accreditation: accreditations[toYear(2027)]
              })
            )
          ).toMatchObject({ outcome: ROW_OUTCOME.INCLUDED })
        }
      )

      it("leaves out and logs an exporter's accreditation served with no list of overseas sites", async ({
        mongoClient,
        organisationReadRepositoryWith
      }) => {
        const warn = vi.fn()

        const accreditations = await accreditationsServedWith(
          { mongoClient, organisationReadRepositoryWith },
          EXPORTER_NUMBER,
          undefined,
          { warn }
        )

        expect(accreditations).not.toHaveProperty('2027')
        expect(warn).toHaveBeenCalledWith({
          message: `Registration ${EXPORTER_NUMBER} accreditation year 2027 was served with no overseas sites`
        })
      })

      it("works out an exporter's standing without an accreditation served with no list of overseas sites", async ({
        mongoClient,
        organisationReadRepositoryWith
      }) => {
        const registration = await registrationServedWith(
          { mongoClient, organisationReadRepositoryWith },
          EXPORTER_NUMBER,
          undefined,
          { warn: vi.fn() }
        )

        expect(registration.standingByDate[toYear(2027)]).toStrictEqual({
          '2027-01-01': { standing: STANDING.REGISTERED_ONLY }
        })
      })

      it("lists no overseas sites on an exporter's accreditation served with an empty list, even where the registration has some", async ({
        mongoClient,
        organisationReadRepositoryWith
      }) => {
        const accreditations = await accreditationsServedWith(
          { mongoClient, organisationReadRepositoryWith },
          EXPORTER_NUMBER,
          []
        )

        expect(accreditations[toYear(2027)]).toHaveProperty('overseasSites', {})
      })

      it("lists no overseas sites on a reprocessor's accreditation, even one served with some", async ({
        mongoClient,
        organisationReadRepositoryWith
      }) => {
        const accreditations = await accreditationsServedWith(
          { mongoClient, organisationReadRepositoryWith },
          REPROCESSOR_NUMBER,
          SERVED_SITES
        )

        expect(accreditations[toYear(2027)]).not.toHaveProperty('overseasSites')
      })
    }
  )

  describe('without the Reg Accred API config', () => {
    it.for(
      /** @type {[string, OrganisationReadRepositoryOptions | undefined][]} */ ([
        ['no options', undefined],
        ['no regAccredApi', {}]
      ])
    )(
      'serves the external accreditation held in the database with %s',
      async ([, options], { organisationReadRepositoryWith, mongoClient }) => {
        const stored = await storeReprocessorWithExternalAccreditation(
          organisationReadRepositoryWith
        )
        const repository = await repositoryWith(mongoClient, options)

        const organisation = await findOrganisation(
          repository,
          stored.organisationNumber
        )

        expect(accreditationNumber2027(organisation)).toBe(
          STORED_ACCREDITATION_NUMBER
        )
      }
    )
  })

  describe('with the Reg Accred API config', () => {
    const options = { regAccredApi }

    it.for(
      /** @type {[string, Year | undefined][]} */ ([
        ['no year', undefined],
        ['2027', toYear(2027)]
      ])
    )(
      "serves the organisation's 2027 accreditation from Reg Accred, not the database, with %s",
      async ([, year], { organisationReadRepositoryWith, mongoClient }) => {
        const requested = serveRegAccred()
        const stored = await storeReprocessorWithExternalAccreditation(
          organisationReadRepositoryWith
        )
        const repository = await repositoryWith(mongoClient, options)

        const organisation = await findOrganisation(
          repository,
          stored.organisationNumber,
          { year }
        )

        expect(accreditationNumber2027(organisation)).toBe(
          REG_ACCRED_ACCREDITATION_NUMBER
        )
        expect(
          requested.map(({ searchParams }) => Object.fromEntries(searchParams))
        ).toStrictEqual([
          { ...firstPage, organisationNumber: stored.organisationNumber }
        ])
      }
    )

    it('leaves out and logs an accreditation from Reg Accred with a status the read model does not know', async ({
      organisationReadRepositoryWith,
      mongoClient
    }) => {
      mswServer.use(
        http.get(`${regAccredApi.baseUrl}/v1/accreditations`, () =>
          HttpResponse.json({
            pageNumber: 1,
            limit: 100,
            totalItems: 1,
            items: [
              {
                organisationNumber: 500056,
                registrationNumber: REPROCESSOR_NUMBER,
                accreditationNumber: REG_ACCRED_ACCREDITATION_NUMBER,
                accreditationYear: 2027,
                wasteProcessingType: 'reprocessor',
                statusHistory: [
                  {
                    status: 'withdrawn',
                    recordedAt: '2026-11-19T09:48:05.144Z'
                  }
                ],
                statusTimeline: [
                  { status: 'withdrawn', effectiveFromDate: '2027-01-01' }
                ],
                tonnageBand: 'up_to_500'
              }
            ]
          })
        )
      )
      const stored = buildOrganisation({ registrations: [reprocessor()] })
      await organisationReadRepositoryWith({ organisations: [stored] })
      const warn = vi.fn()
      const repository = await repositoryWith(mongoClient, options, { warn })

      const organisation = await findOrganisation(
        repository,
        stored.organisationNumber
      )

      expect(
        organisation.registrations[REPROCESSOR_NUMBER].accreditations
      ).not.toHaveProperty('2027')
      expect(warn).toHaveBeenCalledWith({
        message: expect.stringContaining(
          `Reg Accred accreditation ${REG_ACCRED_ACCREDITATION_NUMBER} is invalid`
        )
      })
    })

    it('makes no request to Reg Accred in findAll when there are no organisations', async ({
      organisationReadRepositoryWith,
      mongoClient
    }) => {
      const requested = serveRegAccred()
      await organisationReadRepositoryWith({ organisations: [] })
      const repository = await repositoryWith(mongoClient, options)

      const organisations = await repository.findAllInAllYears()

      expect(organisations).toStrictEqual([])
      expect(requested).toStrictEqual([])
    })

    it('makes no request to Reg Accred in findByOrganisationNumber for a year other than 2027', async ({
      organisationReadRepositoryWith,
      mongoClient
    }) => {
      const requested = serveRegAccred()
      const stored = await storeReprocessorWithExternalAccreditation(
        organisationReadRepositoryWith
      )
      const repository = await repositoryWith(mongoClient, options)

      await repository.findByOrganisationNumberInYear(
        stored.organisationNumber,
        toYear(2026)
      )

      expect(requested).toStrictEqual([])
    })

    it('makes no request to Reg Accred in findAll for a year other than 2027', async ({
      organisationReadRepositoryWith,
      mongoClient
    }) => {
      const stored = await storeReprocessorWithExternalAccreditation(
        organisationReadRepositoryWith
      )
      const requested = serveRegAccred({
        organisationNumber: stored.organisationNumber
      })
      const repository = await repositoryWith(mongoClient, options)

      await repository.findAllInYear(toYear(2026))

      expect(requested).toStrictEqual([])
    })

    it.for(
      /** @type {[string, (repository: OrganisationReadRepository) => Promise<Organisation[]>][]} */ ([
        ['all years', (repository) => repository.findAllInAllYears()],
        ['2027', (repository) => repository.findAllInYear(toYear(2027))]
      ])
    )(
      "requests every organisation's 2027 accreditations from Reg Accred at once when finding all in %s",
      async ([, findAll], { organisationReadRepositoryWith, mongoClient }) => {
        const stored = await storeReprocessorWithExternalAccreditation(
          organisationReadRepositoryWith
        )
        const requested = serveRegAccred({
          organisationNumber: stored.organisationNumber
        })
        const repository = await repositoryWith(mongoClient, options)

        const [organisation] = await findAll(repository)

        expect(accreditationNumber2027(organisation)).toBe(
          REG_ACCRED_ACCREDITATION_NUMBER
        )
        expect(
          requested.map(({ searchParams }) => Object.fromEntries(searchParams))
        ).toStrictEqual([firstPage])
      }
    )
  })

  describe('before 2027 is open', () => {
    beforeEach(() => {
      vi.setSystemTime(new Date('2026-11-10'))
    })

    afterEach(() => {
      config.reset('openNextYear')
    })

    it('asks Reg Accred nothing for findByOrganisationNumber', async ({
      organisationReadRepositoryWith,
      mongoClient
    }) => {
      const requested = serveRegAccred()
      const stored = await storeReprocessorWithExternalAccreditation(
        organisationReadRepositoryWith
      )
      const repository = await repositoryWith(mongoClient, { regAccredApi })

      await repository.findByOrganisationNumberInAllYears(
        stored.organisationNumber
      )

      expect(requested).toStrictEqual([])
    })

    it('asks Reg Accred nothing for findAll', async ({
      organisationReadRepositoryWith,
      mongoClient
    }) => {
      const stored = await storeReprocessorWithExternalAccreditation(
        organisationReadRepositoryWith
      )
      const requested = serveRegAccred({
        organisationNumber: stored.organisationNumber
      })
      const repository = await repositoryWith(mongoClient, { regAccredApi })

      await repository.findAllInAllYears()

      expect(requested).toStrictEqual([])
    })

    it('asks Reg Accred where next year is opened early', async ({
      organisationReadRepositoryWith,
      mongoClient
    }) => {
      config.set('openNextYear', true) // opens 2027
      const stored = await storeReprocessorWithExternalAccreditation(
        organisationReadRepositoryWith
      )
      const requested = serveRegAccred({
        organisationNumber: stored.organisationNumber
      })
      const repository = await repositoryWith(mongoClient, { regAccredApi })

      const [organisation] = await repository.findAllInAllYears()

      expect(requested).toHaveLength(1)
      expect(accreditationNumber2027(organisation)).toBe(
        REG_ACCRED_ACCREDITATION_NUMBER
      )
    })

    it.for(
      /** @type {[string, boolean, string[]][]} */ ([
        ['leaves out', false, []],
        ['serves, where next year is opened early,', true, ['2027']]
      ])
    )(
      '%s an accreditation held in the database',
      async (
        [, openNextYear, years],
        { organisationReadRepositoryWith, mongoClient }
      ) => {
        config.set('openNextYear', openNextYear)
        const stored = buildOrganisation({ registrations: [reprocessor()] })
        await organisationReadRepositoryWith({
          organisations: [stored],
          externalAccreditations: [
            buildExternalAccreditationFor(stored, {
              registrationNumber: toRegistrationNumber(REPROCESSOR_NUMBER),
              year: toYear(2027),
              accreditationNumber: toAccreditationNumber(
                STORED_ACCREDITATION_NUMBER
              )
            })
          ]
        })
        const repository = await repositoryWith(mongoClient)

        const organisation = await findOrganisation(
          repository,
          stored.organisationNumber
        )

        expect(
          Object.keys(
            organisation.registrations[REPROCESSOR_NUMBER].accreditations
          )
        ).toStrictEqual(years)
      }
    )
  })
})
