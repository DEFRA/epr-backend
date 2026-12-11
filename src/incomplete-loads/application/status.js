import { WASTE_PROCESSING_TYPE } from '#domain/organisations/model.js'
import { latestSubmittedSummaryLog } from '#waste-balances/application/latest-submitted-summary-log.js'
import { INCOMPLETE_LOADS_STATUS } from '../index.js'
import { incompleteLoadsOf } from './records.js'
import { laterYearLinkingOf, ledgerIdOf } from './stream.js'

/**
 * @import { Year } from '#common/helpers/dates/year.js'
 * @import { OrganisationNumber, RegistrationNumber } from '#domain/organisations/numbers.js'
 * @import { OrganisationReadRepository, Registration } from '#organisation-read-model/index.js'
 * @import { WasteBalanceLedgerRepository } from '#waste-balances/repository/ledger-port.js'
 * @import { SummaryLogRowStatesRepository, WasteRecordState } from '#waste-records/repository/port.js'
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
 * The stream, its latest submitted log, how the next year links to it and its
 * incomplete loads come with `available`, so a reader serves what decided it.
 *
 * @typedef {({
 *   status: typeof INCOMPLETE_LOADS_STATUS.AVAILABLE,
 *   loads: [WasteRecordState, ...WasteRecordState[]]
 * } & IncompleteLoadsStream) | {
 *   status: Exclude<IncompleteLoadsStatus, typeof INCOMPLETE_LOADS_STATUS.AVAILABLE>
 * }} IncompleteLoadsStanding
 */

/**
 * @template T
 * @param {T[]} items
 * @returns {items is [T, ...T[]]}
 */
const isNonEmpty = (items) => items.length > 0

/**
 * @param {{
 *   organisationReadRepository: OrganisationReadRepository,
 *   ledgerRepository: WasteBalanceLedgerRepository,
 *   summaryLogRowStatesRepository: SummaryLogRowStatesRepository
 * }} repositories
 * @param {IncompleteLoadsKey & { registration: Registration }} stream
 * @returns {Promise<IncompleteLoadsStanding>}
 */
export const incompleteLoadsStatusOf = async (
  repositories,
  { registration, ...key }
) => {
  const { organisationReadRepository, ledgerRepository } = repositories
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
  const stream = { ledgerId, summaryLog, linking }
  const loads = await incompleteLoadsOf(repositories, stream)
  return isNonEmpty(loads)
    ? { status: INCOMPLETE_LOADS_STATUS.AVAILABLE, ...stream, loads }
    : { status: INCOMPLETE_LOADS_STATUS.NO_INCOMPLETE_LOADS }
}
