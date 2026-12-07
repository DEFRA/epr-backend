/** @import { ExporterAccreditation, ExporterRegistration } from '#organisation-read-model/index.js' */
/** @import { ReportRegistration } from './operator-category.js' */

/**
 * @typedef {{ siteName: string, country: string|null, validFrom: Date|null }} OrsDetails
 */

/**
 * Each of an exporter's overseas sites by ORS key: the registration's, and
 * those of the accreditation reported under, whose name and country win for a
 * site on both, even where the accreditation has no country for it. A site is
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
  return new Map([
    ...registeredSiteDetails(registration),
    ...accreditedSiteDetails(
      /** @type {ExporterAccreditation | null} */ (accreditation)
    )
  ])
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
 * The accreditation's overseas sites, each approved from the day it approved
 * it.
 *
 * @param {ExporterAccreditation | null} accreditation
 * @returns {[string, OrsDetails][]}
 */
const accreditedSiteDetails = (accreditation) =>
  Object.entries(accreditation?.overseasSites ?? {}).map(([orsKey, site]) => [
    orsKey,
    {
      siteName: site.name,
      country: site.country ?? null,
      validFrom: site.status === 'approved' ? new Date(site.approvedOn) : null
    }
  ])
