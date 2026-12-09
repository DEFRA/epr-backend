import {
  LOGGING_EVENT_ACTIONS,
  LOGGING_EVENT_CATEGORIES
} from '#common/enums/index.js'
import { SCOPES } from '#common/helpers/auth/constants.js'
import { nextYear } from '#common/helpers/dates/year.js'
import { accreditationForYear } from '#organisation-read-model/index.js'
import {
  accreditationPath,
  registrationPath
} from '#routes/organisations/natural-keys.js'
import { incompleteLoadsCsv } from '../application/incomplete-loads-csv.js'
import { idOf, refuseInvalidPath } from './resource.js'
import { atStreamKeys } from './stream.js'

/**
 * @import { HapiResponseToolkit } from '#common/hapi-types.js'
 * @import { Registration } from '#organisation-read-model/index.js'
 * @import { WasteBalanceLedgerId } from '#waste-balances/repository/ledger-schema.js'
 * @import { StreamRequest } from './stream.js'
 */

/**
 * The stream of the year after, of the same kind: for an accredited stream,
 * the accreditation the registration holds then, which may have a new number.
 *
 * @param {WasteBalanceLedgerId} ledgerId
 * @param {Registration} registration
 * @returns {WasteBalanceLedgerId | null}
 */
const laterLedgerIdOf = (ledgerId, registration) => {
  const year = nextYear(ledgerId.year)
  if (ledgerId.accreditationNumber === null) {
    return { ...ledgerId, year }
  }
  const accreditation = accreditationForYear(registration, year)
  return accreditation
    ? {
        ...ledgerId,
        accreditationNumber: accreditation.accreditationNumber,
        year
      }
    : null
}

/** @param {WasteBalanceLedgerId} ledgerId */
const filenameOf = ({ accreditationNumber, registrationNumber, year }) =>
  `${accreditationNumber ?? registrationNumber}-${year}-incomplete-loads.csv`

const recordsCsvGet = {
  method: 'GET',
  options: {
    auth: { scope: [SCOPES.organisationRead] },
    tags: ['api'],
    validate: { failAction: refuseInvalidPath }
  },
  /**
   * @param {StreamRequest} request
   * @param {HapiResponseToolkit} h
   */
  handler: async (request, h) => {
    const { ledgerId, registration } = request.app
    const csv = await incompleteLoadsCsv(
      request,
      ledgerId,
      laterLedgerIdOf(ledgerId, registration)
    )

    request.logger.info({
      message: `Incomplete loads downloaded for ${idOf(ledgerId)}`,
      event: {
        category: LOGGING_EVENT_CATEGORIES.SERVER,
        action: LOGGING_EVENT_ACTIONS.REQUEST_SUCCESS,
        reference: idOf(ledgerId)
      }
    })

    return h
      .response(csv)
      .type('text/csv; charset=utf-8')
      .header(
        'Content-Disposition',
        `attachment; filename="${filenameOf(ledgerId)}"`
      )
  }
}

export const incompleteLoadsCsvs = [
  atStreamKeys(
    recordsCsvGet,
    `${registrationPath}/incomplete-loads/{year}/records.csv`,
    { accredited: false }
  ),
  atStreamKeys(
    recordsCsvGet,
    `${accreditationPath}/incomplete-loads/records.csv`,
    { accredited: true }
  )
]
