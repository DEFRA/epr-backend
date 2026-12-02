import { StatusCodes } from 'http-status-codes'

import { asServiceMaintainerRead } from '#test/inject-auth.js'
import { setupAuthContext } from '#vite/helpers/setup-auth-mocking.js'
import { buildOverseasSiteInvestigationFlag } from '../repository/contract/test-data.js'
import {
  createServerWithFlags,
  jsonApiBodyOf,
  testWhatReachesTheRoute
} from './route-test-helpers.js'

const url =
  '/organisations/500001/registrations/R26EX0000000001PL/overseas-sites/001/investigation-flag'

describe('DELETE /organisations/{organisationNumber}/registrations/{registrationNumber}/overseas-sites/{orsId}/investigation-flag', () => {
  setupAuthContext()

  testWhatReachesTheRoute(
    async () => {
      const { server, repository } = await createServerWithFlags()
      await repository.create(buildOverseasSiteInvestigationFlag())
      return server
    },
    { method: 'DELETE', url },
    StatusCodes.NO_CONTENT
  )

  it("removes the site's flag, leaving the others", async () => {
    const { server, repository } = await createServerWithFlags()
    const other = buildOverseasSiteInvestigationFlag({ orsId: '002' })
    await repository.create(buildOverseasSiteInvestigationFlag())
    await repository.create(other)

    const response = await server.inject({
      method: 'DELETE',
      url,
      ...asServiceMaintainerRead()
    })

    expect(response.statusCode).toBe(StatusCodes.NO_CONTENT)
    expect(response.payload).toBe('')
    expect(await repository.list()).toEqual([other])
  })

  it('returns 404 for a site with no flag', async () => {
    const { server } = await createServerWithFlags()

    const response = await server.inject({
      method: 'DELETE',
      url,
      ...asServiceMaintainerRead()
    })

    expect(response.statusCode).toBe(StatusCodes.NOT_FOUND)
    expect(jsonApiBodyOf(response)).toEqual({
      errors: [
        {
          status: '404',
          code: 'no-flag',
          title: 'This overseas site has no investigation flag'
        }
      ]
    })
  })

  it('returns 400 for a path that names no 2026 overseas site', async () => {
    const { server } = await createServerWithFlags()

    const response = await server.inject({
      method: 'DELETE',
      url: '/organisations/500001/registrations/R26EX0000000001PL/overseas-sites/ABC/investigation-flag',
      ...asServiceMaintainerRead()
    })

    expect(response.statusCode).toBe(StatusCodes.BAD_REQUEST)
    expect(jsonApiBodyOf(response).errors).toEqual([
      expect.objectContaining({ status: '400', code: 'invalid-path' })
    ])
  })
})
