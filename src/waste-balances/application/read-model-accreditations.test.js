import { describe, expect, it } from 'vitest'

import { calendarDate } from '#common/helpers/date-formatter.js'
import { toYear } from '#common/helpers/dates/year.js'
import { toAccreditationNumber } from '#domain/organisations/numbers.js'
import { PROCESSING_TYPES } from '#domain/summary-logs/meta-fields.js'
import { RECEIVED_LOADS_FOR_EXPORT_2027 } from '#domain/summary-logs/table-schemas/exporter/received-loads-for-export.js'
import { tableSchemasOf } from '#domain/summary-logs/table-schemas/index.js'
import { ROW_OUTCOME } from '#domain/summary-logs/table-schemas/validation-pipeline.js'
import {
  accreditationsByYear,
  approvedStatusFrom,
  buildReadExporterAccreditation,
  buildReadExporterRegistration
} from '#organisation-read-model/test-support.js'

import { ledgerClassificationContextOf } from './read-model-accreditations.js'

/**
 * An exporter's accreditation for the year, approved from its first day, with
 * site '001' approved on `siteApprovedOn`.
 *
 * @param {number} year
 * @param {string} siteApprovedOn
 */
const accreditationOf = (year, siteApprovedOn) =>
  buildReadExporterAccreditation({
    accreditationNumber: toAccreditationNumber(`ACC-${year}`),
    year: toYear(year),
    status: approvedStatusFrom(`${year}-01-01`),
    overseasSites: {
      '001': {
        name: 'Site 001',
        country: 'Germany',
        status: 'approved',
        approvedOn: calendarDate(siteApprovedOn)
      }
    }
  })

/** A 2027 row for a load exported in 2026 and received overseas in 2027. */
const exportedLastYear = {
  ROW_ID: 1000,
  DATE_RECEIVED_FOR_EXPORT: new Date('2026-11-03'),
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
  DATE_OF_EXPORT: new Date('2026-12-10'),
  BASEL_EXPORT_CODE: 'B1010',
  CUSTOMS_CODES: 'HS123',
  CONTAINER_NUMBER: 'CONT001',
  DATE_RECEIVED_BY_OSR: new Date('2027-01-10'),
  OSR_ID: 1,
  DID_WASTE_PASS_THROUGH_AN_INTERIM_SITE: 'No'
}

describe('ledgerClassificationContextOf', () => {
  it("checks a load exported under the previous year's accreditation against that accreditation's sites", () => {
    const thisYears = accreditationOf(2027, '2027-01-01')
    const registration = buildReadExporterRegistration({
      accreditations: accreditationsByYear(
        accreditationOf(2026, '2026-01-01'),
        thisYears
      )
    })

    const contextFor = ledgerClassificationContextOf({
      registration,
      accreditation: thisYears
    })

    expect(
      RECEIVED_LOADS_FOR_EXPORT_2027.classifyForWasteBalance(
        exportedLastYear,
        contextFor(tableSchemasOf(toYear(2027), PROCESSING_TYPES.EXPORTER))
      )
    ).toMatchObject({ outcome: ROW_OUTCOME.INCLUDED })
  })
})
