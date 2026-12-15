import { afterEach, beforeEach, describe, expect, vi } from 'vitest'
import { it } from '#vite/fixtures/organisation-read-mongo.js'

import { toYear } from '#common/helpers/dates/year.js'
import { toRegistrationNumber } from '#domain/organisations/numbers.js'
import { buildExternalAccreditationFor } from '#organisation-read-model/domain/test-data.js'
import { createOrganisationBuilders } from '#repositories/organisations/contract/test-data.js'
import {
  ACCREDITATION_NUMBER,
  EXPORTER_NUMBER,
  GRANTED_AT,
  REPROCESSOR_NUMBER,
  accreditation,
  approvedTimeline,
  exporter,
  exporterAccreditation,
  findOrganisation,
  granted,
  overseasSites,
  reprocessor,
  storedWithout
} from './contract/organisation-read-test-helpers.js'

/** @import { OrganisationReadRepositoryWith } from '#vite/fixtures/organisation-read-mongo.js' */
/** @import { AccreditationStatus, StatusTimeline } from '#organisation-read-model/domain/model.js' */
/** @import { StatusHistoryEntryOf } from '#domain/organisations/accreditation.js' */
/** @import { StoredRegistrationStatus } from '#domain/organisations/model.js' */

const { buildOrganisation } = createOrganisationBuilders()

const externalAccreditation2027 = {
  accreditationNumber: 'A27ER5000560000AL',
  prnIssuance: { tonnageBand: 'up_to_500' },
  status: {
    current: 'approved',
    lastUpdatedAt: '2026-12-14T10:31:00.000Z',
    timeline: [{ status: 'approved', at: '2027-01-01T00:00:00.000Z' }]
  },
  year: 2027
}

const storedAccreditation2026 = {
  accreditationNumber: ACCREDITATION_NUMBER,
  prnIssuance: { tonnageBand: 'over_10000' },
  status: {
    current: 'approved',
    lastUpdatedAt: GRANTED_AT,
    timeline: approvedTimeline('2026-07-01')
  },
  year: 2026
}

/** A reprocessor holding a stored 2026 accreditation. */
const accreditedIn2026 = () => {
  const granted2026 = accreditation()
  return buildOrganisation({
    registrations: [reprocessor({ accreditationId: granted2026.id })],
    accreditations: [granted2026]
  })
}

describe('stored and external accreditations together', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-03-10') })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it("serves a registration's stored and external accreditations side by side, each by its year", async ({
    organisationReadRepositoryWith
  }) => {
    const stored = accreditedIn2026()
    const repository = await organisationReadRepositoryWith({
      organisations: [stored],
      externalAccreditations: [
        buildExternalAccreditationFor(stored, {
          registrationNumber: toRegistrationNumber(REPROCESSOR_NUMBER)
        })
      ]
    })

    const organisation = await findOrganisation(
      repository,
      stored.organisationNumber
    )

    expect(
      organisation.registrations[REPROCESSOR_NUMBER].accreditations
    ).toStrictEqual({
      2026: storedAccreditation2026,
      2027: externalAccreditation2027
    })
  })

  it('dates the status of each year from the accreditation held for it', async ({
    organisationReadRepositoryWith
  }) => {
    const stored = accreditedIn2026()
    const repository = await organisationReadRepositoryWith({
      organisations: [stored],
      externalAccreditations: [
        buildExternalAccreditationFor(stored, {
          registrationNumber: toRegistrationNumber(REPROCESSOR_NUMBER)
        })
      ]
    })

    const organisation = await findOrganisation(
      repository,
      stored.organisationNumber
    )

    expect(
      organisation.registrations[REPROCESSOR_NUMBER].standingByDate
    ).toStrictEqual({
      2026: {
        '2026-02-01': { standing: 'registeredOnly' },
        '2026-07-01': { standing: 'accredited' }
      },
      2027: { '2027-01-01': { standing: 'accredited' } }
    })
  })

  it('leaves out an accreditation for a year not yet open, and its status dates', async ({
    organisationReadRepositoryWith
  }) => {
    vi.setSystemTime(new Date('2026-11-10'))
    const stored = accreditedIn2026()
    const repository = await organisationReadRepositoryWith({
      organisations: [stored],
      externalAccreditations: [
        buildExternalAccreditationFor(stored, {
          registrationNumber: toRegistrationNumber(REPROCESSOR_NUMBER)
        })
      ]
    })

    const organisation = await findOrganisation(
      repository,
      stored.organisationNumber
    )

    const registration = organisation.registrations[REPROCESSOR_NUMBER]
    expect(Object.keys(registration.accreditations)).toEqual(['2026'])
    expect(Object.keys(registration.standingByDate)).toEqual(['2026'])
  })

  describe('when the registration is cancelled', () => {
    const CANCELLED_AT = '2027-02-15T09:00:00.000Z'

    /**
     * The 2027 accreditation's status, served when the registration service
     * holds `timeline` and the registration, once approved, makes
     * `registrationChanges`.
     *
     * @param {OrganisationReadRepositoryWith} organisationReadRepositoryWith
     * @param {StatusTimeline<AccreditationStatus>} timeline
     * @param {StatusHistoryEntryOf<StoredRegistrationStatus>[]} [registrationChanges]
     */
    const findCancelledWithExternal = async (
      organisationReadRepositoryWith,
      timeline,
      registrationChanges = [{ status: 'cancelled', updatedAt: CANCELLED_AT }]
    ) => {
      const stored = buildOrganisation({
        registrations: [
          reprocessor({
            statusHistory: [...granted('approved'), ...registrationChanges]
          })
        ]
      })
      const repository = await organisationReadRepositoryWith({
        organisations: [stored],
        externalAccreditations: [
          buildExternalAccreditationFor(stored, {
            registrationNumber: toRegistrationNumber(REPROCESSOR_NUMBER),
            status: {
              current: timeline[timeline.length - 1].status,
              lastUpdatedAt: '2026-12-14T10:31:00.000Z',
              timeline
            }
          })
        ]
      })
      const organisation = await findOrganisation(
        repository,
        stored.organisationNumber
      )
      return organisation.registrations[REPROCESSOR_NUMBER]?.accreditations[
        toYear(2027)
      ]?.status
    }

    it('serves its external accreditation as cancelled from the day the registration was cancelled', async ({
      organisationReadRepositoryWith
    }) => {
      const status = await findCancelledWithExternal(
        organisationReadRepositoryWith,
        [{ status: 'approved', at: '2027-01-01T00:00:00.000Z' }]
      )

      expect(status).toStrictEqual({
        current: 'cancelled',
        lastUpdatedAt: CANCELLED_AT,
        timeline: [
          { status: 'approved', at: '2027-01-01T00:00:00.000Z' },
          { status: 'cancelled', at: CANCELLED_AT }
        ]
      })
    })

    it('leaves out the changes the registration service records after the registration was cancelled', async ({
      organisationReadRepositoryWith
    }) => {
      const status = await findCancelledWithExternal(
        organisationReadRepositoryWith,
        [
          { status: 'approved', at: '2027-01-01T00:00:00.000Z' },
          { status: 'suspended', at: '2027-03-01T00:00:00.000Z' }
        ]
      )

      expect(status.timeline).toStrictEqual([
        { status: 'approved', at: '2027-01-01T00:00:00.000Z' },
        { status: 'cancelled', at: CANCELLED_AT }
      ])
    })

    it("cancels its external accreditation from the registration's cancellation when the registration service cancels it later", async ({
      organisationReadRepositoryWith
    }) => {
      const status = await findCancelledWithExternal(
        organisationReadRepositoryWith,
        [
          { status: 'approved', at: '2027-01-01T00:00:00.000Z' },
          { status: 'cancelled', at: '2027-03-01T00:00:00.000Z' }
        ]
      )

      expect(status).toStrictEqual({
        current: 'cancelled',
        lastUpdatedAt: CANCELLED_AT,
        timeline: [
          { status: 'approved', at: '2027-01-01T00:00:00.000Z' },
          { status: 'cancelled', at: CANCELLED_AT }
        ]
      })
    })

    it('leaves out an external accreditation that starts after the registration was cancelled', async ({
      organisationReadRepositoryWith
    }) => {
      const status = await findCancelledWithExternal(
        organisationReadRepositoryWith,
        [{ status: 'approved', at: '2027-01-01T00:00:00.000Z' }],
        [{ status: 'cancelled', updatedAt: '2026-11-01T09:00:00.000Z' }]
      )

      expect(status).toBeUndefined()
    })

    it('serves the external accreditation as the registration service holds it once the registration is reinstated', async ({
      organisationReadRepositoryWith
    }) => {
      /** @type {StatusTimeline<AccreditationStatus>} */
      const timeline = [{ status: 'approved', at: '2027-01-01T00:00:00.000Z' }]

      const status = await findCancelledWithExternal(
        organisationReadRepositoryWith,
        timeline,
        [
          { status: 'cancelled', updatedAt: CANCELLED_AT },
          { status: 'approved', updatedAt: '2027-03-01T09:00:00.000Z' }
        ]
      )

      expect(status).toStrictEqual({
        current: 'approved',
        lastUpdatedAt: '2026-12-14T10:31:00.000Z',
        timeline
      })
    })

    it('serves an external accreditation the registration service has already cancelled as it holds it', async ({
      organisationReadRepositoryWith
    }) => {
      /** @type {StatusTimeline<AccreditationStatus>} */
      const timeline = [
        { status: 'approved', at: '2027-01-01T00:00:00.000Z' },
        { status: 'cancelled', at: '2027-01-20T00:00:00.000Z' }
      ]

      const status = await findCancelledWithExternal(
        organisationReadRepositoryWith,
        timeline
      )

      expect(status).toStrictEqual({
        current: 'cancelled',
        lastUpdatedAt: '2026-12-14T10:31:00.000Z',
        timeline
      })
    })
  })

  it('leaves out and logs an external accreditation with no status changes', async ({
    organisationReadRepositoryWith
  }) => {
    const stored = buildOrganisation({ registrations: [reprocessor()] })
    const logger = { warn: vi.fn() }
    const repository = await organisationReadRepositoryWith({
      organisations: [stored],
      externalAccreditations: [
        buildExternalAccreditationFor(stored, {
          registrationNumber: toRegistrationNumber(REPROCESSOR_NUMBER),
          status: {
            current: 'approved',
            lastUpdatedAt: '2026-12-14T10:31:00.000Z',
            timeline: []
          }
        })
      ],
      logger
    })

    const organisation = await findOrganisation(
      repository,
      stored.organisationNumber
    )

    expect(
      organisation.registrations[REPROCESSOR_NUMBER].accreditations
    ).toStrictEqual({})
    expect(logger.warn).toHaveBeenCalledWith({
      message: `Registration ${REPROCESSOR_NUMBER} external accreditation year 2027 has no status changes`
    })
  })

  it('gives an external accreditation only to the registration with its number', async ({
    organisationReadRepositoryWith
  }) => {
    const stored = buildOrganisation({
      registrations: [reprocessor(), exporter()]
    })
    const other = buildOrganisation({
      registrations: [
        reprocessor({
          registrationNumber: toRegistrationNumber('R26ER5001189999PL')
        })
      ]
    })
    const repository = await organisationReadRepositoryWith({
      organisations: [stored, other],
      externalAccreditations: [
        buildExternalAccreditationFor(stored, {
          registrationNumber: toRegistrationNumber(REPROCESSOR_NUMBER)
        })
      ]
    })

    const organisation = await findOrganisation(
      repository,
      stored.organisationNumber
    )
    const otherOrganisation = await findOrganisation(
      repository,
      other.organisationNumber
    )

    expect(
      organisation.registrations[EXPORTER_NUMBER].accreditations
    ).toStrictEqual({})
    expect(
      otherOrganisation.registrations[toRegistrationNumber('R26ER5001189999PL')]
        .accreditations
    ).toStrictEqual({})
  })

  it('serves nothing for an external accreditation whose registration no organisation holds', async ({
    organisationReadRepositoryWith
  }) => {
    const stored = buildOrganisation({ registrations: [reprocessor()] })
    const repository = await organisationReadRepositoryWith({
      organisations: [stored],
      externalAccreditations: [
        buildExternalAccreditationFor(stored, {
          registrationNumber: toRegistrationNumber('R26ER5001189999PL')
        })
      ]
    })

    const organisation = await findOrganisation(
      repository,
      stored.organisationNumber
    )

    expect(Object.keys(organisation.registrations)).toStrictEqual([
      REPROCESSOR_NUMBER
    ])
    expect(
      organisation.registrations[REPROCESSOR_NUMBER].accreditations
    ).toStrictEqual({})
  })

  it('leaves out a registration the model drops, even when it holds an external accreditation', async ({
    organisationReadRepositoryWith
  }) => {
    const stored = buildOrganisation({
      registrations: [reprocessor(), storedWithout(exporter(), 'validFrom')]
    })
    const repository = await organisationReadRepositoryWith({
      organisations: [stored],
      externalAccreditations: [
        buildExternalAccreditationFor(stored, {
          registrationNumber: toRegistrationNumber(EXPORTER_NUMBER)
        })
      ]
    })

    const organisation = await findOrganisation(
      repository,
      stored.organisationNumber
    )

    expect(Object.keys(organisation.registrations)).toStrictEqual([
      REPROCESSOR_NUMBER
    ])
  })

  it("lists the registration's overseas sites on an exporter's stored accreditation, and its own on its external one", async ({
    organisationReadRepositoryWith
  }) => {
    const granted2026 = exporterAccreditation()
    const stored = buildOrganisation({
      registrations: [exporter({ accreditationId: granted2026.id })],
      accreditations: [granted2026]
    })
    const repository = await organisationReadRepositoryWith({
      organisations: [stored],
      overseasSites,
      externalAccreditations: [
        buildExternalAccreditationFor(stored, {
          registrationNumber: toRegistrationNumber(EXPORTER_NUMBER),
          overseasSites: {
            '003': {
              name: 'Gamma Reprocessor',
              country: 'Spain',
              status: 'pending'
            }
          }
        })
      ]
    })

    const organisation = await findOrganisation(
      repository,
      stored.organisationNumber
    )

    const { accreditations } = organisation.registrations[EXPORTER_NUMBER]
    expect(accreditations[toYear(2026)]).toHaveProperty('overseasSites', {
      '001': {
        name: 'Beta Reprocessor',
        country: 'Germany',
        status: 'approved',
        approvedOn: '2026-01-01'
      },
      '002': { name: 'Alpha Reprocessor', country: 'France', status: 'pending' }
    })
    expect(accreditations[toYear(2027)]).toHaveProperty('overseasSites', {
      '003': { name: 'Gamma Reprocessor', country: 'Spain', status: 'pending' }
    })
  })

  it('serves only stored accreditations from find, which does not read external ones yet', async ({
    organisationReadRepositoryWith
  }) => {
    const stored = accreditedIn2026()
    const repository = await organisationReadRepositoryWith({
      organisations: [stored],
      externalAccreditations: [
        buildExternalAccreditationFor(stored, {
          registrationNumber: toRegistrationNumber(REPROCESSOR_NUMBER)
        })
      ]
    })

    const { items } = await repository.find({
      organisationNumber: stored.organisationNumber,
      page: 1,
      pageSize: 10
    })

    expect(
      items[0].registrations[REPROCESSOR_NUMBER].accreditations
    ).toStrictEqual({ 2026: storedAccreditation2026 })
  })

  it("serves a registration's stored and external accreditations from findAll", async ({
    organisationReadRepositoryWith
  }) => {
    const stored = accreditedIn2026()
    const repository = await organisationReadRepositoryWith({
      organisations: [stored],
      externalAccreditations: [
        buildExternalAccreditationFor(stored, {
          registrationNumber: toRegistrationNumber(REPROCESSOR_NUMBER)
        })
      ]
    })

    const [organisation] = await repository.findAllInAllYears()

    expect(
      organisation.registrations[REPROCESSOR_NUMBER].accreditations
    ).toStrictEqual({
      2026: storedAccreditation2026,
      2027: externalAccreditation2027
    })
  })
})
