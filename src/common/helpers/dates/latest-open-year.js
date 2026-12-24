import { config } from '#root/config.js'
import { latestOpenYearGiven } from './year.js'

/** @import { Year } from './year.js' */

/**
 * The latest year the service serves: the current UTC year, or the year after
 * it where the environment opens it early.
 * @param {Date} [now]
 * @returns {Year}
 */
export function latestOpenYear(now = new Date()) {
  return latestOpenYearGiven(config.get('openNextYear'), now)
}
