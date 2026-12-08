/** @import { ExporterAccreditation, ExporterRegistration } from '#organisation-read-model/index.js' */
/** @import { ReportRegistration } from './operator-category.js' */

/**
 * @typedef {{ siteName: string|null, country: string|null, validFrom: Date|null }} OrsDetails
 */

/**
 * Each of an exporter's overseas sites by ORS key, from the accreditation
 * reported under, or from the registration where there is none. A site is
 * approved only from the day that accreditation approved it. A reprocessor has
 * none.
 *
 * @param {ReportRegistration} reportRegistration
 * @returns {Map<string, OrsDetails>}
 */
export function orsDetailsOf({ registration, accreditation }) {
  if (!('overseasSites' in registration)) {
    return new Map()
  }
  if (accreditation === null) {
    return new Map(registeredSiteDetails(registration))
  }
  return new Map(
    accreditedSiteDetails(/** @type {ExporterAccreditation} */ (accreditation))
  )
}

/**
 * The registration's overseas sites, none of them approved.
 *
 * @param {ExporterRegistration} registration
 * @returns {[string, OrsDetails][]}
 */
const registeredSiteDetails = (registration) =>
  Object.entries(registration.overseasSites).map(([orsKey, site]) => [
    orsKey,
    { siteName: site.name, country: site.address.country, validFrom: null }
  ])

/**
 * The accreditation's overseas sites, by the name and country it holds for
 * each, if any, each approved from the day it approved it.
 *
 * @param {ExporterAccreditation} accreditation
 * @returns {[string, OrsDetails][]}
 */
const accreditedSiteDetails = (accreditation) =>
  Object.entries(accreditation.overseasSites).map(([orsKey, site]) => [
    orsKey,
    {
      siteName: site.name ?? null,
      country: site.country ?? null,
      validFrom: site.status === 'approved' ? new Date(site.approvedOn) : null
    }
  ])
