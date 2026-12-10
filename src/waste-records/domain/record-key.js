/**
 * The key that identifies a waste-record row wherever rows are compared or
 * looked up.
 *
 * @param {string} wasteRecordType
 * @param {string | number} rowId
 */
export const recordKey = (wasteRecordType, rowId) =>
  `${wasteRecordType}:${rowId}`
