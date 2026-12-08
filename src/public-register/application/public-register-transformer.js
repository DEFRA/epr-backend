/**
 * Transforms read-model organisations into public register row objects
 */

/** @import {AppliedForMaterial, Material, TonnageBand} from '#domain/organisations/model.js' */
/** @import {AccreditationCommon, AccreditationStatus, Organisation, Registration} from '#organisation-read-model/index.js' */
/** @import {PublicRegisterRow} from './types.js' */
/** @import {ReportComplianceData, ReportComplianceEntry} from '#reports/application/report-compliance.js' */
/** @import {RegistrationNumber} from '#domain/organisations/numbers.js' */
/** @import {Year} from '#common/helpers/dates/year.js' */

import {
  changeOn,
  firstApprovedAt,
  accreditationForYear
} from '#organisation-read-model/index.js'
import { lastDayOfYear } from '#common/helpers/dates/year.js'
import {
  GLASS_RECYCLING_PROCESS,
  MATERIAL,
  WASTE_PROCESSING_TYPE
} from '#domain/organisations/model.js'
import {
  capitalize,
  formatAddress,
  formatResolvedMaterial,
  formatTonnageBand,
  getAnnexIIProcess,
  uppercaseString
} from '#common/helpers/formatters.js'
import { formatDate } from '#common/helpers/date-formatter.js'
import { reportableRegistrations } from '#reports/application/reportable-registrations.js'
import chunk from 'lodash.chunk'
import { config } from '#root/config.js'

const BATCH_SIZE = Number(config.get('publicRegister.batchSize'))

/** @type {ReadonlySet<string>} */
const GLASS_RECYCLING_PROCESSES = new Set(
  Object.values(GLASS_RECYCLING_PROCESS)
)

/**
 * Annex II lists glass by the material applied for, whatever its process.
 *
 * @param {Material} material
 * @returns {AppliedForMaterial}
 */
const appliedForMaterial = (material) =>
  GLASS_RECYCLING_PROCESSES.has(material)
    ? MATERIAL.GLASS
    : /** @type {AppliedForMaterial} */ (material)

/**
 * A period missing from submittedDates has no reporting obligation, so is 'N/A'.
 */
function buildReportComplianceFields(periods, submittedDates) {
  return Object.fromEntries(
    periods.map((period) => {
      if (!submittedDates.has(period.key)) {
        return [period.label, 'N/A']
      }
      const date = submittedDates.get(period.key)
      return [period.label, date ? formatDate(date) : '']
    })
  )
}

/**
 * The status at the end of `year`. Unchanged since then, it is the current one;
 * otherwise the year's last change, dated when it took effect.
 *
 * @param {AccreditationCommon} accreditation
 * @param {Year} year
 * @returns {{ status: AccreditationStatus | undefined, changedAt: string | undefined }}
 */
const statusAtYearEnd = ({ status }, year) => {
  const change = changeOn(status.timeline, lastDayOfYear(year))
  return change === status.timeline.at(-1)
    ? { status: status.current, changedAt: status.lastUpdatedAt }
    : { status: change?.status, changedAt: change?.at }
}

/**
 * @param {Organisation} organisation
 * @param {RegistrationNumber} registrationNumber
 * @param {Registration} registration
 * @param {Record<string, string>} reportComplianceFields
 * @param {Year} year
 * @returns {PublicRegisterRow}
 */
function transformRegAcc(
  organisation,
  registrationNumber,
  registration,
  reportComplianceFields,
  year
) {
  const accreditation = accreditationForYear(registration, year)
  const yearEnd = accreditation && statusAtYearEnd(accreditation, year)
  return {
    type: capitalize(registration.wasteProcessingType),
    businessName: organisation.name,
    companiesHouseNumber: organisation.companiesHouseNumber ?? '',
    organisationNumber: organisation.organisationNumber,
    registeredOffice: formatAddress(
      organisation.registeredAddress ?? organisation.address
    ),
    appropriateAgency: uppercaseString(registration.submittedToRegulator.code),
    registrationNumber,
    tradingName: organisation.tradingName ?? '',
    reprocessingSite:
      registration.wasteProcessingType === WASTE_PROCESSING_TYPE.REPROCESSOR
        ? formatAddress(registration.site.address)
        : '',
    packagingWasteCategory: formatResolvedMaterial(registration.material),
    annexIIProcess: getAnnexIIProcess(
      appliedForMaterial(registration.material)
    ),
    accreditationStatus: yearEnd?.status ? capitalize(yearEnd.status) : '',
    accreditationNo: accreditation?.accreditationNumber ?? '',
    tonnageBand: formatTonnageBand(
      /** @type {TonnageBand} */ (accreditation?.prnIssuance.tonnageBand)
    ),
    activeDate: formatDate(
      firstApprovedAt(accreditation?.status.timeline ?? [])
    ),
    dateLastChanged: formatDate(yearEnd?.changedAt),
    ...reportComplianceFields
  }
}

/**
 * @param {Organisation[]} batch
 * @param {ReportComplianceData} reportComplianceData
 * @param {Year} year
 * @returns {PublicRegisterRow[]}
 */
function processBatch(batch, { periods, entries }, year) {
  return reportableRegistrations(batch).map(
    ({ organisation, registrationNumber, registration, key }) =>
      transformRegAcc(
        organisation,
        registrationNumber,
        registration,
        buildReportComplianceFields(
          periods,
          /** @type {ReportComplianceEntry} */ (entries.get(key)).submittedDates
        ),
        year
      )
  )
}

/**
 * Transforms organisations into public register row objects
 * Processes in chunks to avoid blocking event loop
 * @param {Organisation[]} organisations - Organisations as the read model serves them
 * @param {ReportComplianceData} reportComplianceData - Compliance data for the same organisations, to populate period columns
 * @param {Year} year - The year whose accreditations the rows show
 * @returns {Promise<PublicRegisterRow[]>} - Array of row objects ready for CSV export
 */
export async function transform(organisations, reportComplianceData, year) {
  const results = []

  for (const batch of chunk(organisations, BATCH_SIZE)) {
    results.push(...processBatch(batch, reportComplianceData, year))
    await new Promise((resolve) => setImmediate(resolve))
  }

  return results
}
