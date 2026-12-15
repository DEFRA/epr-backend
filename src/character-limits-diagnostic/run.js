import { TEST_ORGANISATION_NUMBERS } from '#common/helpers/parse-test-organisations.js'
import { findCharacterLimitBreaches } from '#character-limits-diagnostic/application/find-character-limit-breaches.js'

/** @import { StartedServer } from '#common/hapi-types.js' */
/** @import { CharacterLimitBreach, CharacterLimitBreaches } from '#character-limits-diagnostic/application/find-character-limit-breaches.js' */

const LOCK_NAME = 'character-limits-diagnostic'

/** @param {CharacterLimitBreach} breach */
const formatBreachLine = (breach) =>
  [
    '2026 value over 2027 character limit:',
    `organisationNumber=${breach.organisationNumber}`,
    `testOrganisation=${breach.testOrganisation}`,
    `registrationNumber=${breach.registrationNumber}`,
    `accreditationNumber=${breach.accreditationNumber}`,
    `processingType=${breach.processingType}`,
    `table=${breach.tableName}`,
    `field=${breach.field}`,
    `limit=${breach.limit}`,
    `longest=${breach.longest}`,
    `rows=${breach.rowCount}`
  ].join(' ')

/** @param {CharacterLimitBreaches} result */
const formatSummaryLine = ({ ledgers, rows, columnsOverLimit }) =>
  [
    'Character limits diagnostic:',
    'year=2026',
    `ledgers=${ledgers}`,
    `rows=${rows}`,
    `columnsOverLimit=${columnsOverLimit}`,
    'excludingTestOrganisations=true'
  ].join(' ')

/** @param {StartedServer} server */
const runDiagnostic = async (server) => {
  const result = await findCharacterLimitBreaches({
    ...server.app,
    testOrganisationNumbers: TEST_ORGANISATION_NUMBERS
  })

  for (const breach of result.breaches) {
    server.logger.info({ message: formatBreachLine(breach) })
  }

  server.logger.info({ message: formatSummaryLine(result) })
}

/**
 * Read-only startup diagnostic: which operators' latest 2026 summary logs hold
 * values the 2027.02 template's character limits would reject. Logs lengths,
 * never values. Removed once the result is known.
 *
 * @param {StartedServer} server
 */
export const runCharacterLimitsDiagnostic = async (server) => {
  try {
    const lock = await server.locker.lock(LOCK_NAME)
    if (!lock) {
      server.logger.info({
        message: 'Unable to obtain lock, skipping character limits diagnostic'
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
      message: 'Failed to run character limits diagnostic'
    })
  }
}
