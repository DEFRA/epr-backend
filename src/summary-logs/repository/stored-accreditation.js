/** @import { SummaryLogAccreditation } from '#domain/summary-logs/model.js' */
/** @import { StoredSummaryLog } from './port.js' */
/** @import { WriteStamp } from '#common/helpers/write-at-version.js' */

import { WRITE_ID } from '#common/helpers/write-at-version.js'

/**
 * @param {string} id
 * @param {Pick<StoredSummaryLog, 'accreditationNumber'>} stored
 * @returns {SummaryLogAccreditation}
 */
const accreditationOf = (id, { accreditationNumber }) => {
  if (
    accreditationNumber === null ||
    (typeof accreditationNumber === 'string' && accreditationNumber)
  ) {
    return { accreditationNumber }
  }
  throw new TypeError(
    `Summary log ${id} is stored with an accreditation in no shape a summary log can take: accreditationNumber ${accreditationNumber}`
  )
}

/**
 * Reads a stored summary log as the domain declares it, by its numbers alone,
 * dropping any database ids an older one holds.
 *
 * @template {StoredSummaryLog} T
 * @param {string} id
 * @param {T & WriteStamp} stored
 * @returns {Omit<T, 'organisationId' | 'registrationId' | 'accreditationId' | 'accreditationNumber' | 'lastWriteId'> & SummaryLogAccreditation}
 */
export const readStoredSummaryLog = (id, stored) => {
  const {
    organisationId: _organisationId,
    registrationId: _registrationId,
    accreditationId: _id,
    accreditationNumber: _number,
    [WRITE_ID]: _stamp,
    ...summaryLog
  } = stored
  return { ...summaryLog, ...accreditationOf(id, stored) }
}
