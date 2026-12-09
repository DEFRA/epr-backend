import { WASTE_PROCESSING_TYPE } from '#domain/organisations/model.js'
import { latestSubmittedSummaryLog } from '#waste-balances/application/latest-submitted-summary-log.js'
import { INCOMPLETE_LOADS_STATUS } from '../index.js'
import { ledgerIdOf } from './stream.js'

/**
 * @import { Year } from '#common/helpers/dates/year.js'
 * @import { OrganisationNumber, RegistrationNumber } from '#domain/organisations/numbers.js'
 * @import { OrganisationReadRepository, Registration } from '#organisation-read-model/index.js'
 * @import { WasteBalanceLedgerRepository } from '#waste-balances/repository/ledger-port.js'
 * @import { WasteBalanceLedgerId } from '#waste-balances/repository/ledger-schema.js'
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
 * @typedef {NonNullable<Awaited<ReturnType<typeof latestSubmittedSummaryLog>>>} SubmittedSummaryLog
 */

/**
 * The stream and its latest submitted log come with `available`, so a reader
 * serves the log that decided it.
 *
 * @typedef {{
 *   status: typeof INCOMPLETE_LOADS_STATUS.AVAILABLE,
 *   ledgerId: WasteBalanceLedgerId,
 *   summaryLog: SubmittedSummaryLog
 * } | {
 *   status: Exclude<IncompleteLoadsStatus, typeof INCOMPLETE_LOADS_STATUS.AVAILABLE>
 * }} IncompleteLoadsStanding
 */

/**
 * @param {{
 *   organisationReadRepository: OrganisationReadRepository,
 *   ledgerRepository: WasteBalanceLedgerRepository
 * }} repositories
 * @param {IncompleteLoadsKey & { registration: Registration }} stream
 * @returns {Promise<IncompleteLoadsStanding>}
 */
export const incompleteLoadsStatusOf = async (
  { organisationReadRepository, ledgerRepository },
  { registration, ...key }
) => {
  if (registration.wasteProcessingType !== WASTE_PROCESSING_TYPE.EXPORTER) {
    return { status: INCOMPLETE_LOADS_STATUS.NOT_AN_EXPORTER }
  }
  const ledgerId = await ledgerIdOf(organisationReadRepository, key)
  if (ledgerId === null) {
    return { status: INCOMPLETE_LOADS_STATUS.NO_ACCREDITATION }
  }
  const summaryLog = await latestSubmittedSummaryLog(ledgerRepository, ledgerId)
  return summaryLog
    ? { status: INCOMPLETE_LOADS_STATUS.AVAILABLE, ledgerId, summaryLog }
    : { status: INCOMPLETE_LOADS_STATUS.NO_SUBMITTED_SUMMARY_LOG }
}
