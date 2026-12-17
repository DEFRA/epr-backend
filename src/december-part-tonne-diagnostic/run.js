import { findDecemberPartTonnes } from '#december-part-tonne-diagnostic/application/find-december-part-tonnes.js'

/** @import { StartedServer } from '#common/hapi-types.js' */
/** @import { DecemberPartTonnes, MaterialPartTonnes } from '#december-part-tonne-diagnostic/application/find-december-part-tonnes.js' */

const LOCK_NAME = 'december-part-tonne-diagnostic'

/** @param {DecemberPartTonnes} accreditation */
const formatAccreditationLine = (accreditation) =>
  [
    'December part-tonnes:',
    `organisationNumber=${accreditation.organisationNumber}`,
    `registrationNumber=${accreditation.registrationNumber}`,
    `accreditationNumber=${accreditation.accreditationNumber}`,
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

/** @param {MaterialPartTonnes} total */
const formatMaterialLine = ({ material, withDecemberBalance, affected }) =>
  [
    'December part-tonnes by material:',
    `material=${material}`,
    `withDecemberBalance=${withDecemberBalance}`,
    `affected=${affected}`,
    `recoverableTonnes=${affected}`
  ].join(' ')

/** @param {DecemberPartTonnes[]} accreditations */
const formatSummaryLine = (accreditations) => {
  const affected = accreditations.filter((a) => a.affected).length
  return [
    'December part-tonne diagnostic:',
    'year=2026',
    `withDecemberBalance=${accreditations.length}`,
    `affected=${affected}`,
    `recoverableTonnes=${affected}`
  ].join(' ')
}

/** @param {StartedServer} server */
const runDiagnostic = async (server) => {
  const { accreditations, materials } = await findDecemberPartTonnes(server.app)

  for (const accreditation of accreditations) {
    server.logger.info({ message: formatAccreditationLine(accreditation) })
  }
  for (const total of materials) {
    server.logger.info({ message: formatMaterialLine(total) })
  }

  server.logger.info({ message: formatSummaryLine(accreditations) })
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
