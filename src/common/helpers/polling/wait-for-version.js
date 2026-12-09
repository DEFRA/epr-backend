import { config } from '#root/config.js'
import { readAtMinimumVersion } from './read-at-minimum-version.js'

/**
 * The callers are tests and dev endpoints, which read their own writes
 * straight away, so the first read again comes soon.
 */
const SOON_AFTER_THE_WRITE_MS = 1

/**
 * Reads a resource until its version is at least `expectedVersion`, as
 * `readAtMinimumVersion` does, within the configured consistency budget. The
 * repository is asked for that version too, so one whose findById waits for a
 * minimum version itself, as the organisations repository does, answers not
 * found only for a record that can never be found.
 *
 * Returns the resource read. The shape varies by repository (organisations,
 * summary-logs, ...), so the return is intentionally untyped.
 *
 * @template {string} Id
 * @param {{
 *   findById(id: Id, minimumVersion: number): Promise<{ version: number } | null>
 * }} repository - Repository instance with findById method
 * @param {Id} id - Resource ID to poll
 * @param {number} expectedVersion - Version number to wait for
 * @returns {Promise<any>}
 * @throws A 500 consistency timeout if the resource never reaches the version
 */
export const waitForVersion = async (repository, id, expectedVersion) =>
  readAtMinimumVersion(
    () => repository.findById(id, expectedVersion),
    expectedVersion,
    {
      budgetMs: config.get('mongo.eventualConsistency.budgetMs'),
      firstWaitMs: SOON_AFTER_THE_WRITE_MS
    }
  )
