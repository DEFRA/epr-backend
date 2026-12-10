import { createTestServer } from '#test/create-test-server.js'
import { invalidArg } from '#test/type-helpers.js'
import { createInMemoryOverseasSiteMatchDecisionsRepository } from '../repository/inmemory.js'

/** @import { OverseasSiteMatchDecisionsRepository, OverseasSiteMatchDecisionsRepositoryFactory } from '../repository/port.js' */

/**
 * A test server whose decisions the test can read and write directly.
 *
 * @param {OverseasSiteMatchDecisionsRepositoryFactory} [factory]
 */
export const createServerWithDecisions = async (
  factory = createInMemoryOverseasSiteMatchDecisionsRepository()
) => {
  const server = await createTestServer({
    repositories: { overseasSiteMatchDecisionsRepository: factory }
  })
  /** @type {OverseasSiteMatchDecisionsRepository} */
  const repository = factory(invalidArg(null))
  return { server, repository }
}
