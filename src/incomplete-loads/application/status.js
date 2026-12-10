import { WASTE_PROCESSING_TYPE } from '#domain/organisations/model.js'
import { latestSubmittedSummaryLog } from '#waste-balances/application/latest-submitted-summary-log.js'
import { INCOMPLETE_LOADS_STATUS } from '../index.js'
import { ledgerIdOf } from './stream.js'

/**
 * @import { Year } from '#common/helpers/dates/year.js'
 * @import { OrganisationNumber, RegistrationNumber } from '#domain/organisations/numbers.js'
 * @import { OrganisationReadRepository, Registration } from '#organisation-read-model/index.js'
 * @import { WasteBalanceLedgerRepository } from '#waste-balances/repository/ledger-port.js'
 * @import { IncompleteLoadsStatus } from '../index.js'
 */

/**
 * @typedef {{
 *   organisationNumber: OrganisationNumber,
 *   registrationNumber: RegistrationNumber,
 *   accredited: boolean,
 *   year: Year
 * }} IncompleteLoadsKey
 */

/**
 * @param {{
 *   organisationReadRepository: OrganisationReadRepository,
 *   ledgerRepository: WasteBalanceLedgerRepository
 * }} repositories
 * @param {IncompleteLoadsKey & { registration: Registration }} stream
 * @returns {Promise<IncompleteLoadsStatus>}
 */
export const incompleteLoadsStatusOf = async (
  { organisationReadRepository, ledgerRepository },
  { registration, ...key }
) => {
  if (registration.wasteProcessingType !== WASTE_PROCESSING_TYPE.EXPORTER) {
    return INCOMPLETE_LOADS_STATUS.NOT_AN_EXPORTER
  }
  const ledgerId = await ledgerIdOf(organisationReadRepository, key)
  if (ledgerId === null) {
    return INCOMPLETE_LOADS_STATUS.NO_ACCREDITATION
  }
  return (await latestSubmittedSummaryLog(ledgerRepository, ledgerId))
    ? INCOMPLETE_LOADS_STATUS.AVAILABLE
    : INCOMPLETE_LOADS_STATUS.NO_SUBMITTED_SUMMARY_LOG
}
