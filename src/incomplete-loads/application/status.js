import { WASTE_PROCESSING_TYPE } from '#domain/organisations/model.js'
import { latestSubmittedSummaryLog } from '#waste-balances/application/latest-submitted-summary-log.js'
import { INCOMPLETE_LOADS_STATUS } from '../index.js'
import { hasIncompleteLoad } from './records.js'
import { laterYearLinkingOf, ledgerIdOf } from './stream.js'

/**
 * @import { Year } from '#common/helpers/dates/year.js'
 * @import { OrganisationNumber, RegistrationNumber } from '#domain/organisations/numbers.js'
 * @import { OrganisationReadRepository, Registration } from '#organisation-read-model/index.js'
 * @import { WasteBalanceLedgerRepository } from '#waste-balances/repository/ledger-port.js'
 * @import { SummaryLogRowStatesRepository } from '#waste-records/repository/port.js'
 * @import { IncompleteLoadsStatus } from '../index.js'
 * @import { IncompleteLoadsStream } from './records.js'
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
 * @typedef {{
 *   organisationReadRepository: OrganisationReadRepository,
 *   ledgerRepository: WasteBalanceLedgerRepository,
 *   summaryLogRowStatesRepository: SummaryLogRowStatesRepository
 * }} StatusRepositories
 */

/**
 * The statuses decided before any row is read.
 *
 * @typedef {Exclude<IncompleteLoadsStatus,
 *   typeof INCOMPLETE_LOADS_STATUS.AVAILABLE | typeof INCOMPLETE_LOADS_STATUS.NO_INCOMPLETE_LOADS
 * >} NoLoadsToReadStatus
 */

/**
 * The stream whose loads to read, or why there are none to read.
 *
 * @param {Omit<StatusRepositories, 'summaryLogRowStatesRepository'>} repositories
 * @param {IncompleteLoadsKey & { registration: Registration }} stream
 * @returns {Promise<{ stream: IncompleteLoadsStream } | { status: NoLoadsToReadStatus }>}
 */
export const incompleteLoadsStreamOf = async (
  { organisationReadRepository, ledgerRepository },
  { registration, ...key }
) => {
  if (registration.wasteProcessingType !== WASTE_PROCESSING_TYPE.EXPORTER) {
    return { status: INCOMPLETE_LOADS_STATUS.NOT_AN_EXPORTER }
  }
  const linking = laterYearLinkingOf(key)
  if (linking === null) {
    return { status: INCOMPLETE_LOADS_STATUS.NOT_LINKABLE }
  }
  const ledgerId = await ledgerIdOf(organisationReadRepository, key)
  if (ledgerId === null) {
    return { status: INCOMPLETE_LOADS_STATUS.NO_ACCREDITATION }
  }
  const summaryLog = await latestSubmittedSummaryLog(ledgerRepository, ledgerId)
  if (!summaryLog) {
    return { status: INCOMPLETE_LOADS_STATUS.NO_SUBMITTED_SUMMARY_LOG }
  }
  return { stream: { ledgerId, summaryLog, linking } }
}

/**
 * @param {StatusRepositories} repositories
 * @param {IncompleteLoadsKey & { registration: Registration }} stream
 * @returns {Promise<IncompleteLoadsStatus>}
 */
export const incompleteLoadsStatusOf = async (repositories, stream) => {
  const resolved = await incompleteLoadsStreamOf(repositories, stream)
  if ('status' in resolved) {
    return resolved.status
  }
  return (await hasIncompleteLoad(repositories, resolved.stream))
    ? INCOMPLETE_LOADS_STATUS.AVAILABLE
    : INCOMPLETE_LOADS_STATUS.NO_INCOMPLETE_LOADS
}
