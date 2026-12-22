const HIGHEST_ORS_ID = 999

const ORS_ID_LENGTH = 3

const ORS_ID = /^\d{3}$/

/**
 * As many new ORS IDs as asked for, one after another. The first is the one
 * the registration service offers, or a higher one where that would not be
 * above every ORS ID already used. Malformed ORS IDs clash with none, so they
 * do not count. `null` where there are not enough left.
 *
 * @param {number} count
 * @param {{ offered: string[], used: string[] }} orsIds
 * @returns {string[] | null}
 */
export const newOrsIds = (count, { offered, used }) => {
  const highestUsed = Math.max(
    0,
    ...used.filter((orsId) => ORS_ID.test(orsId)).map(Number)
  )
  const first = Math.max(Math.min(...offered.map(Number)), highestUsed + 1)
  return first + count - 1 > HIGHEST_ORS_ID
    ? null
    : Array.from({ length: count }, (_, index) =>
        String(first + index).padStart(ORS_ID_LENGTH, '0')
      )
}
