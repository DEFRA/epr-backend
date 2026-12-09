import { previousYear } from '#common/helpers/dates/year.js'
import {
  linksYears,
  tableSchemasOf
} from '#domain/summary-logs/table-schemas/index.js'
import { accreditationForYear } from '#organisation-read-model/index.js'
import { latestSubmittedSummaryLog } from '#waste-balances/application/latest-submitted-summary-log.js'
import {
  classificationContextOf,
  previousYearClassificationContextOf
} from '#waste-balances/application/read-model-accreditations.js'

/** @import { Year } from '#common/helpers/dates/year.js' */
/** @import { OrganisationNumber, RegistrationNumber } from '#domain/organisations/numbers.js' */
/** @import { ProcessingType } from '#domain/summary-logs/meta-fields.js' */
/** @import { OrganisationReadRepository } from '#organisation-read-model/index.js' */
/** @import { SummaryLogFileId } from '#domain/summary-logs/ids.js' */
/** @import { RowClassificationContext } from '#waste-balances/domain/waste-balance-classification.js' */
/** @import { PreviousYearClassificationContext } from '#domain/summary-logs/table-schemas/validation-pipeline.js' */
/** @import { WasteBalanceLedgerRepository } from '#waste-balances/repository/ledger-port.js' */
/** @import { WasteBalanceLedgerId } from '#waste-balances/repository/ledger-schema.js' */
/** @import { SummaryLogRegistration } from './registration-for-summary-log.js' */
/** @import { SubmittedSummaryLog } from './validate-issue-logging.js' */

/**
 * Everything outside the workbook a summary log's reading depends on
 * (ADR-0058, ADR-0060). `previousYearPosition` is absent when the previous
 * year's classification keys are.
 *
 * @typedef {RowClassificationContext & {
 *   previousYearPosition?: number | null
 * }} SummaryLogContext
 */

/**
 * @typedef {{
 *   number: number,
 *   summaryLogId: SummaryLogFileId,
 *   ledgerId: import('#waste-balances/repository/ledger-schema.js').WasteBalanceLedgerId
 * }} PreviousYearSubmission
 */

/**
 * @typedef {{
 *   ledgerRepository: WasteBalanceLedgerRepository,
 *   organisationReadRepository: OrganisationReadRepository,
 *   summaryLog: Pick<SubmittedSummaryLog, 'organisationNumber' | 'registrationNumber' | 'accreditationNumber' | 'year'>,
 *   registration: SummaryLogRegistration,
 *   processingType: ProcessingType
 * }} SummaryLogContextParams
 */

/**
 * The accreditation the registration held in `year`, read for that year alone.
 *
 * @param {{
 *   organisationReadRepository: OrganisationReadRepository,
 *   organisationNumber: OrganisationNumber,
 *   registrationNumber: RegistrationNumber,
 *   year: Year
 * }} params
 */
const accreditationHeldIn = async ({
  organisationReadRepository,
  organisationNumber,
  registrationNumber,
  year
}) => {
  const organisation =
    await organisationReadRepository.findByOrganisationNumber(
      organisationNumber,
      { year }
    )
  const registration = organisation?.registrations[registrationNumber]
  return (registration && accreditationForYear(registration, year)) ?? null
}

/**
 * A registration's stream of one kind in a year: an accredited stream's is that
 * year's accreditation, whose number can differ, and it has none when the
 * registration held no accreditation that year.
 *
 * @param {{
 *   organisationReadRepository: OrganisationReadRepository,
 *   organisationNumber: OrganisationNumber,
 *   registrationNumber: RegistrationNumber,
 *   accredited: boolean,
 *   year: Year
 * }} params
 * @returns {Promise<{
 *   ledgerId: WasteBalanceLedgerId | null,
 *   accreditation: Awaited<ReturnType<typeof accreditationHeldIn>>
 * }>}
 */
export const registrationStreamIn = async ({
  organisationReadRepository,
  organisationNumber,
  registrationNumber,
  accredited,
  year
}) => {
  /** @type {WasteBalanceLedgerId} */
  const ledgerId = {
    organisationNumber,
    registrationNumber,
    accreditationNumber: null,
    year
  }
  if (!accredited) {
    return { ledgerId, accreditation: null }
  }

  const accreditation = await accreditationHeldIn({
    organisationReadRepository,
    organisationNumber,
    registrationNumber,
    year
  })
  return {
    ledgerId: accreditation && {
      ...ledgerId,
      accreditationNumber: accreditation.accreditationNumber
    },
    accreditation
  }
}

/**
 * A summary log's own stream in another year.
 *
 * @param {{
 *   organisationReadRepository: OrganisationReadRepository,
 *   summaryLog: SummaryLogContextParams['summaryLog'],
 *   year: Year
 * }} params
 */
export const streamIn = ({ organisationReadRepository, summaryLog, year }) =>
  registrationStreamIn({
    organisationReadRepository,
    organisationNumber: summaryLog.organisationNumber,
    registrationNumber: summaryLog.registrationNumber,
    accredited: summaryLog.accreditationNumber !== null,
    year
  })

/**
 * @param {WasteBalanceLedgerRepository} ledgerRepository
 * @param {WasteBalanceLedgerId} ledgerId
 * @returns {Promise<PreviousYearSubmission | null>}
 */
const latestSubmissionIn = async (ledgerRepository, ledgerId) => {
  const latest = await latestSubmittedSummaryLog(ledgerRepository, ledgerId)
  return (
    latest && {
      number: latest.number,
      summaryLogId: latest.summaryLogId,
      ledgerId
    }
  )
}

/**
 * The previous year's keys of the context, read from the summary log's own
 * stream.
 *
 * @param {Omit<SummaryLogContextParams, 'processingType'>} params
 * @returns {Promise<{ previousYearKeys: Pick<SummaryLogContext, 'previousYearPosition'> & PreviousYearClassificationContext, previousYearSubmission: PreviousYearSubmission | null }>}
 */
const previousYearOf = async ({
  ledgerRepository,
  organisationReadRepository,
  summaryLog
}) => {
  const { ledgerId, accreditation } = await streamIn({
    organisationReadRepository,
    summaryLog,
    year: previousYear(summaryLog.year)
  })
  const previousYearSubmission =
    ledgerId && (await latestSubmissionIn(ledgerRepository, ledgerId))
  return {
    previousYearKeys: {
      previousYearPosition: previousYearSubmission?.number ?? null,
      ...(summaryLog.accreditationNumber !== null &&
        previousYearClassificationContextOf(accreditation))
    },
    previousYearSubmission
  }
}

/**
 * The context a summary log is read against, built the same way at validation
 * and at submission so their hashes compare, and the previous-year submission
 * it was read from, so filling in linked rows reads the same one.
 *
 * @param {SummaryLogContextParams} params
 * @returns {Promise<{ context: SummaryLogContext, previousYearSubmission: PreviousYearSubmission | null }>}
 */
export const summaryLogContextOf = async ({ processingType, ...params }) => {
  const tableSchemas = tableSchemasOf(params.summaryLog.year, processingType)
  const context = {
    tableSchemas,
    ...classificationContextOf(params.registration)
  }
  if (!linksYears(tableSchemas)) {
    return { context, previousYearSubmission: null }
  }

  const { previousYearKeys, previousYearSubmission } =
    await previousYearOf(params)
  return {
    context: { ...context, ...previousYearKeys },
    previousYearSubmission
  }
}
