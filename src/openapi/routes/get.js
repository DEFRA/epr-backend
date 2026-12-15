import { readFileSync } from 'node:fs'

/** @import { HapiResponseToolkit } from '#common/hapi-types.js' */

export const OPENAPI_PATH = '/openapi/api-spec.json'

const document = readFileSync(
  new URL('../api-spec.json', import.meta.url),
  'utf8'
)

/**
 * The committed OpenAPI document, unauthenticated so the CDP API Hub can read it.
 */
export const openapi = {
  method: 'GET',
  path: OPENAPI_PATH,
  options: {
    auth: false
  },
  /** @param {unknown} _request @param {HapiResponseToolkit} h */
  handler: (_request, h) => h.response(document).type('application/json')
}
