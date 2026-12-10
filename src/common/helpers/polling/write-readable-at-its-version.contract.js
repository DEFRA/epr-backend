import { describe, expect } from 'vitest'

/** @import { TestAPI } from 'vitest' */

/**
 * One versioned write a repository has made, and its read of the record the
 * write changed.
 *
 * @typedef {object} VersionedWrite
 * @property {{ version: number }} written - what the write returned
 * @property {(minimumVersion: number) => Promise<{ version: number } | null>} readAt -
 *   the repository's read of the record at a minimum version
 */

/**
 * Proves a repository's versioned write is readable straight away at the
 * version it returns, as the write returned it. A lagging in-memory adapter's
 * run proves the read waits for the version, and a MongoDB adapter's run
 * proves it honours the port.
 *
 * A repository opts in from its own contract with a fixture that makes the
 * write and gives its read at a minimum version. Vitest reads which fixtures
 * the write needs from the names it destructures.
 *
 * @template Fixtures
 * @param {TestAPI<Fixtures>} repositoryTest
 * @param {(fixtures: Fixtures, use: (write: VersionedWrite) => Promise<void>) => Promise<void>} versionedWrite
 */
export const testWriteReadableAtItsVersion = (
  repositoryTest,
  versionedWrite
) => {
  const it = repositoryTest.extend({ versionedWrite })

  describe('a versioned write', () => {
    it('is readable straight away at the version it returns, as it returned it', async ({
      versionedWrite: { written, readAt }
    }) => {
      expect(await readAt(written.version)).toEqual(written)
    })
  })
}
