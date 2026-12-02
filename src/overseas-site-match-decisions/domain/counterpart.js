/** @import { CounterpartCopy } from '../repository/port.js' */

/**
 * Whether two copies are on the same application and so are one copy.
 *
 * @param {CounterpartCopy} a
 * @param {CounterpartCopy} b
 */
export const isSameCopy = (a, b) =>
  a.year === b.year &&
  a.applicationReference === b.applicationReference &&
  a.siteId === b.siteId
