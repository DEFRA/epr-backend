import { previousYear } from '#common/helpers/dates/year.js'
import {
  linksYears,
  tableSchemasOf
} from '#summary-logs/domain/table-schemas/index.js'
import { accreditationForYear } from '#organisation-read-model/index.js'
import { isUploadedRegisteredOnly } from '#summary-logs/domain/numbers.js'
import { latestSubmittedSummaryLog } from '#waste-balances/application/latest-submitted-summary-log.js'
import {
  classificationContextOf,
  previousYearClassificationContextOf
} from '#waste-balances/application/read-model-accreditations.js'
import { pickLedgerId } from '#waste-balances/repository/ledger-schema.js'

/** @import { Year } from '#common/helpers/dates/year.js' */
/** @import { OrganisationNumber, RegistrationNumber } from '#domain/organisations/numbers.js' */
/** @import { ProcessingType } from '#summary-logs/domain/meta-fields.js' */
/** @import { OrganisationReadRepository } from '#organisation-read-model/index.js' */
/** @import { SummaryLogFileId } from '#summary-logs/domain/ids.js' */
/** @import { RowClassificationContext } from '#waste-balances/domain/waste-balance-classification.js' */
/** @import { PreviousYearClassificationContext } from '#summary-logs/domain/table-schemas/validation-pipeline.js' */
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
export const accreditationHeldIn = async ({
  organisationReadRepository,
  organisationNumber,
  registrationNumber,
  year
}) => {
  const organisation =
    await organisationReadRepository.findByOrganisationNumberInYear(
      organisationNumber,
      year
    )
  const registration = organisation?.registrations[registrationNumber]
  return (registration && accreditationForYear(registration, year)) ?? null
}

/**
 * A summary log's own stream in another year: an accredited log's is that
 * year's accreditation, whose number can differ, and it has none when the
 * registration held no accreditation that year.
 *
 * @param {{
 *   organisationReadRepository: OrganisationReadRepository,
 *   summaryLog: SummaryLogContextParams['summaryLog'],
 *   year: Year
 * }} params
 * @returns {Promise<{
 *   ledgerId: WasteBalanceLedgerId | null,
 *   accreditation: Awaited<ReturnType<typeof accreditationHeldIn>>
 * }>}
 */
export const streamIn = async ({
  organisationReadRepository,
  summaryLog,
  year
}) => {
  const ledgerId = { ...pickLedgerId(summaryLog), year }
  if (isUploadedRegisteredOnly(summaryLog)) {
    return { ledgerId, accreditation: null }
  }

  const accreditation = await accreditationHeldIn({
    organisationReadRepository,
    organisationNumber: summaryLog.organisationNumber,
    registrationNumber: summaryLog.registrationNumber,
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
      ...(!isUploadedRegisteredOnly(summaryLog) &&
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
