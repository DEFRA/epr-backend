import Hapi from '@hapi/hapi'
import { describe, expect, it } from 'vitest'

import { reportsRoutesPlugin } from './plugin.js'

const serverWithDefaultAuth = () => {
  const server = Hapi.server()
  server.auth.scheme('anyone', () => ({
    authenticate: (_request, h) => h.authenticated({ credentials: {} })
  }))
  server.auth.strategy('anyone', 'anyone')
  server.auth.default('anyone')
  return server
}

const routesPlugin = /** @type {import('@hapi/hapi').Plugin<void>} */ (
  /** @type {unknown} */ (reportsRoutesPlugin)
)

const PROVIDERS = [
  'organisationReadRepository',
  'packagingRecyclingNotesRepository',
  'reportsRepository',
  'summaryLogRowStatesRepository',
  'summaryLogsRepository',
  'systemLogsRepository'
]

const BASE =
  '/organisations/{organisationNumber}/registrations/{registrationNumber}'
const SUBMISSION = '{cadence}/{period}/submissions/{submissionNumber}'

const ROUTES = [
  'get /v1/organisations/reports/submissions',
  `get ${BASE}/reports/{year}/calendar`,
  `get ${BASE}/reports/{year}/${SUBMISSION}`,
  `get ${BASE}/accreditations/{year}/reports/${SUBMISSION}`,
  `get ${BASE}/reports/{year}/${SUBMISSION}/resubmission-reasons`,
  `get ${BASE}/accreditations/{year}/reports/${SUBMISSION}/resubmission-reasons`,
  `post ${BASE}/reports/{year}/${SUBMISSION}`,
  `post ${BASE}/reports/{year}/${SUBMISSION}/request-resubmission`,
  `post ${BASE}/reports/{year}/${SUBMISSION}/status`,
  `post ${BASE}/reports/{year}/${SUBMISSION}/unsubmit`,
  `post ${BASE}/accreditations/{year}/reports/${SUBMISSION}`,
  `post ${BASE}/accreditations/{year}/reports/${SUBMISSION}/request-resubmission`,
  `post ${BASE}/accreditations/{year}/reports/${SUBMISSION}/status`,
  `post ${BASE}/accreditations/{year}/reports/${SUBMISSION}/unsubmit`,
  `patch ${BASE}/reports/{year}/${SUBMISSION}`,
  `patch ${BASE}/accreditations/{year}/reports/${SUBMISSION}`,
  `delete ${BASE}/reports/{year}/${SUBMISSION}`,
  `delete ${BASE}/accreditations/{year}/reports/${SUBMISSION}`
]

describe('the reports routes plugin', () => {
  it('declares exactly these dependencies', () => {
    expect(reportsRoutesPlugin.dependencies).toEqual(PROVIDERS)
  })

  it.for(PROVIDERS)('refuses to start without %s', async (missing) => {
    const server = serverWithDefaultAuth()
    for (const name of PROVIDERS.filter((provider) => provider !== missing)) {
      await server.register({ name, register: () => {} })
    }
    await server.register(routesPlugin)

    await expect(server.initialize()).rejects.toThrow(missing)
  })

  it('serves the report routes', async () => {
    const server = serverWithDefaultAuth()
    for (const name of PROVIDERS) {
      await server.register({ name, register: () => {} })
    }
    await server.register(routesPlugin)
    await server.initialize()

    expect(
      server.table().map(({ method, path }) => `${method} ${path}`)
    ).toEqual(ROUTES)
  })
})
