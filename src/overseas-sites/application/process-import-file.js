import { parse } from '../parsers/ors-spreadsheet-parser.js'
import { SpreadsheetValidationError } from '#adapters/parsers/summary-logs/exceljs-parser.js'
import { ORS_FILE_RESULT_STATUS } from '#overseas-sites/domain/import-status.js'

/**
 * @import { TypedLogger } from '#common/hapi-types.js'
 * @import { FindByPropertiesParams, OverseasSitesRepository } from '#overseas-sites/repository/port.js'
 * @import { OrganisationNumber, RegistrationNumber } from '#domain/organisations/numbers.js'
 * @import { OrganisationAdministrationRepository } from '#repositories/organisations/administration-port.js'
 * @import { SystemLogsRepository, SystemLogHumanActor } from '#system-logs/index.js'
 */

/**
 * @typedef {{ field?: string, message: string }} OrsFileError
 */

/**
 * @typedef {{
 *   errors: OrsFileError[]
 *   mappingsUpdated: number
 *   registrationNumber: RegistrationNumber | null
 *   sitesCreated: number
 *   status: string
 * }} OrsFileResult
 */

/**
 * The ids of the overseas sites an import has found or created so far, keyed
 * by the sites' properties. The import looks a site up here before it asks
 * the repository, whose reads may not yet see a site the import has just
 * created.
 *
 * @typedef {Map<string, string>} ImportedSiteIds
 */

/**
 * Processes a single ORS spreadsheet file: parses it, creates overseas site
 * records, and replaces the registration's overseasSites map.
 *
 * @param {Buffer} buffer - Excel file contents
 * @param {object} deps
 * @param {OverseasSitesRepository} deps.overseasSitesRepository
 * @param {OrganisationAdministrationRepository} deps.organisationAdministrationRepository
 * @param {SystemLogsRepository} deps.systemLogsRepository
 * @param {TypedLogger} deps.logger
 * @param {SystemLogHumanActor} deps.user
 * @param {ImportedSiteIds} importedSiteIds - the sites earlier files of the
 *   same import found or created, which this file adds to
 * @returns {Promise<OrsFileResult>}
 */
export const processImportFile = async (
  buffer,
  {
    overseasSitesRepository,
    organisationAdministrationRepository,
    systemLogsRepository,
    logger,
    user
  },
  importedSiteIds
) => {
  const { metadata, sites, errors } = await parseSpreadsheet(buffer, logger)

  if (!metadata) {
    return failureResult(null, errors)
  }

  if (errors.length > 0) {
    return failureResult(metadata.registrationNumber, errors)
  }

  const resolved = await resolveRegistration(
    organisationAdministrationRepository,
    metadata
  )
  if (resolved.error) {
    return failureResult(metadata.registrationNumber, [resolved.error])
  }
  const { org, registration } = resolved

  const { overseasSitesMap, sitesCreated } = await findOrCreateOverseasSites(
    sites,
    overseasSitesRepository,
    importedSiteIds
  )

  const replaced =
    await organisationAdministrationRepository.replaceRegistrationOverseasSites(
      org.id,
      org.version,
      registration.id,
      overseasSitesMap
    )

  if (!replaced) {
    return failureResult(metadata.registrationNumber, [
      {
        field: 'version',
        message: `Failed to update registration ${metadata.registrationNumber} — version conflict`
      }
    ])
  }

  const mappingsUpdated = Object.keys(overseasSitesMap).length

  await recordImportSystemLog(systemLogsRepository, logger, {
    user,
    organisationId: org.id,
    organisationNumber: org.organisationNumber,
    registrationId: registration.id,
    registrationNumber: metadata.registrationNumber,
    sitesCreated,
    mappingsUpdated
  })

  logger.info({
    message: `Processed ORS file: ${sitesCreated} sites created, ${sites.length - sitesCreated} reused for registration ${metadata.registrationNumber}`
  })

  return {
    status: ORS_FILE_RESULT_STATUS.SUCCESS,
    sitesCreated,
    mappingsUpdated,
    registrationNumber: metadata.registrationNumber,
    errors: []
  }
}

/**
 * Parses the spreadsheet, reporting a file whose structure is invalid as a
 * file error without metadata.
 *
 * @param {Buffer} buffer
 * @param {TypedLogger} logger
 */
const parseSpreadsheet = async (buffer, logger) => {
  try {
    return await parse(buffer)
  } catch (err) {
    if (err instanceof SpreadsheetValidationError) {
      logger.warn({
        err,
        message: `Invalid ORS spreadsheet structure: ${err.message}`
      })
      return {
        metadata: null,
        sites: [],
        errors: [{ field: 'file', message: err.message }]
      }
    }
    throw err
  }
}

/**
 * @param {Omit<FindByPropertiesParams, 'validFrom'> & { validFrom: Date | null }} properties
 */
const siteKey = ({ name, country, address, coordinates, validFrom }) =>
  JSON.stringify([
    name,
    country,
    address.line1,
    address.line2 ?? null,
    address.townOrCity,
    address.stateOrRegion ?? null,
    address.postcode ?? null,
    coordinates ?? null,
    validFrom?.getTime() ?? null
  ])

const findOrCreateOverseasSites = async (
  sites,
  overseasSitesRepository,
  importedSiteIds
) => {
  /** @type {Record<string, { overseasSiteId: string }>} */
  const overseasSitesMap = {}
  let sitesCreated = 0

  for (const site of sites) {
    const properties = {
      name: site.name,
      address: site.address,
      country: site.country,
      coordinates: site.coordinates ?? undefined,
      validFrom: site.validFrom ? new Date(site.validFrom) : null
    }

    const key = siteKey(properties)
    let overseasSiteId = importedSiteIds.get(key)

    if (!overseasSiteId) {
      const existing =
        await overseasSitesRepository.findByProperties(properties)

      if (existing) {
        overseasSiteId = existing.id
      } else {
        const now = new Date()
        const created = await overseasSitesRepository.create({
          ...properties,
          createdAt: now,
          updatedAt: now
        })
        overseasSiteId = created.id
        sitesCreated++
      }
      importedSiteIds.set(key, overseasSiteId)
    }

    overseasSitesMap[site.orsId] = { overseasSiteId }
  }

  return { overseasSitesMap, sitesCreated }
}

const resolveRegistration = async (
  organisationAdministrationRepository,
  metadata
) => {
  const org =
    await organisationAdministrationRepository.findByOrganisationNumber(
      metadata.organisationNumber
    )
  if (!org) {
    return {
      error: {
        field: 'orgId',
        message: `Organisation with orgId ${metadata.organisationNumber} not found`
      }
    }
  }

  const registration = org.registrations.find(
    (r) => r.registrationNumber === metadata.registrationNumber
  )
  if (!registration) {
    return {
      error: {
        field: 'registrationNumber',
        message: `Registration ${metadata.registrationNumber} not found in organisation ${metadata.organisationNumber}`
      }
    }
  }

  return { org, registration }
}

/**
 * @param {SystemLogsRepository} systemLogsRepository
 * @param {TypedLogger} logger
 * @param {{
 *   user: SystemLogHumanActor
 *   organisationId: string
 *   organisationNumber: OrganisationNumber
 *   registrationId: string
 *   registrationNumber: RegistrationNumber
 *   sitesCreated: number
 *   mappingsUpdated: number
 * }} importCompleted
 */
const recordImportSystemLog = async (
  systemLogsRepository,
  logger,
  {
    user,
    organisationId,
    organisationNumber,
    registrationId,
    registrationNumber,
    sitesCreated,
    mappingsUpdated
  }
) => {
  try {
    await systemLogsRepository.insert({
      createdAt: new Date(),
      createdBy: user,
      event: {
        category: 'entity',
        subCategory: 'overseas-sites',
        action: 'import-completed'
      },
      context: {
        organisationId,
        organisationNumber,
        registrationId,
        registrationNumber,
        sitesCreated,
        mappingsUpdated
      }
    })
  } catch (systemLogErr) {
    logger.warn({
      message: `Failed to write system log for ORS import on registration ${registrationNumber}: ${systemLogErr.message}`
    })
  }
}

/**
 * @param {RegistrationNumber | null} registrationNumber
 * @param {OrsFileError[]} errors
 * @returns {OrsFileResult}
 */
const failureResult = (registrationNumber, errors) => ({
  status: ORS_FILE_RESULT_STATUS.FAILURE,
  sitesCreated: 0,
  mappingsUpdated: 0,
  registrationNumber,
  errors
})
