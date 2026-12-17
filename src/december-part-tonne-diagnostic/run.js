import { findDecemberPartTonnes } from '#december-part-tonne-diagnostic/application/find-december-part-tonnes.js'

/** @import { StartedServer } from '#common/hapi-types.js' */
/** @import { Year } from '#common/helpers/dates/year.js' */
/** @import { DecemberPartTonnes, MaterialPartTonnes } from '#december-part-tonne-diagnostic/application/find-december-part-tonnes.js' */

const LOCK_NAME = 'december-part-tonne-diagnostic'

/**
 * @param {string} generatedAt
 * @param {DecemberPartTonnes} accreditation
 */
const formatAccreditationLine = (generatedAt, accreditation) =>
  [
    'December part-tonnes:',
    `generatedAt=${generatedAt}`,
    `organisationNumber=${accreditation.organisationNumber}`,
    `registrationNumber=${accreditation.registrationNumber}`,
    `accreditationNumber=${accreditation.accreditationNumber}`,
    `accreditationStatus=${accreditation.accreditationStatus}`,
    `material=${accreditation.material}`,
    `wasteProcessingType=${accreditation.wasteProcessingType}`,
    `nonDecemberAvailable=${accreditation.nonDecemberAvailable}`,
    `decemberAvailable=${accreditation.decemberAvailable}`,
    `affected=${accreditation.affected}`,
    `awaitingAuthorisationTonnage=${accreditation.awaitingAuthorisationTonnage}`,
    `awaitingAcceptanceTonnage=${accreditation.awaitingAcceptanceTonnage}`,
    `awaitingCancellationTonnage=${accreditation.awaitingCancellationTonnage}`,
    `acceptedTonnage=${accreditation.acceptedTonnage}`,
    `cancelledTonnage=${accreditation.cancelledTonnage}`
  ].join(' ')

/**
 * @param {string} generatedAt
 * @param {MaterialPartTonnes} total
 */
const formatMaterialLine = (
  generatedAt,
  { material, withDecemberAvailable, affected }
) =>
  [
    'December part-tonnes by material:',
    `generatedAt=${generatedAt}`,
    `material=${material}`,
    `withDecemberAvailable=${withDecemberAvailable}`,
    `affected=${affected}`,
    `recoverableTonnes=${affected}`
  ].join(' ')

/**
 * @param {string} generatedAt
 * @param {Year} year
 * @param {DecemberPartTonnes[]} accreditations
 */
const formatSummaryLine = (generatedAt, year, accreditations) => {
  const affected = accreditations.filter((a) => a.affected).length
  return [
    'December part-tonne diagnostic:',
    `generatedAt=${generatedAt}`,
    `year=${year}`,
    `withDecemberAvailable=${accreditations.length}`,
    `affected=${affected}`,
    `recoverableTonnes=${affected}`
  ].join(' ')
}

/** @param {StartedServer} server */
const runDiagnostic = async (server) => {
  const generatedAt = new Date().toISOString()
  const { year, accreditations, materials } = await findDecemberPartTonnes(
    server.app
  )

  for (const accreditation of accreditations) {
    server.logger.info({
      message: formatAccreditationLine(generatedAt, accreditation)
    })
  }
  for (const total of materials) {
    server.logger.info({ message: formatMaterialLine(generatedAt, total) })
  }

  server.logger.info({
    message: formatSummaryLine(generatedAt, year, accreditations)
  })
}

/**
 * Read-only startup diagnostic, removed once the result is known.
 *
 * @param {StartedServer} server
 */
export const runDecemberPartTonneDiagnostic = async (server) => {
  try {
    const lock = await server.locker.lock(LOCK_NAME)
    if (!lock) {
      server.logger.info({
        message:
          'Unable to obtain lock, skipping December part-tonne diagnostic'
      })
      return
    }
    try {
      await runDiagnostic(server)
    } finally {
      await lock.free()
    }
  } catch (error) {
    server.logger.error({
      err: error,
      message: 'Failed to run December part-tonne diagnostic'
    })
  }
}
