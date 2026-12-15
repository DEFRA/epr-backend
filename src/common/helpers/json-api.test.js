import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import Boom from '@hapi/boom'
import Hapi from '@hapi/hapi'
import Joi from 'joi'

import {
  acceptsJsonApi,
  hasUnsupportedParameter,
  invalidRequestRefusal,
  jsonApiErrorsSchema,
  noQuerySchema,
  validatedByJoi
} from './json-api.js'

describe('acceptsJsonApi', () => {
  it.each([
    ['no Accept header', undefined],
    ['the JSON:API media type', 'application/vnd.api+json'],
    [
      'it with a profile',
      'application/vnd.api+json; profile="https://example.com/a"'
    ],
    ['it with a weight', 'application/vnd.api+json;q=0.9'],
    ['it in another case', 'Application/VND.API+JSON'],
    ['any media type', '*/*'],
    ['any application type', 'text/html, application/*;q=0.5'],
    [
      'one plain instance beside one with a parameter',
      'application/vnd.api+json; charset=utf-8, application/vnd.api+json'
    ],
    [
      'a profile whose quoted value holds a comma and a semicolon',
      'application/vnd.api+json; profile="https://example.com/a;b,c"'
    ]
  ])('accepts %s', (_case, accept) => {
    expect(acceptsJsonApi(accept)).toBe(true)
  })

  it.each([
    ['it with a charset', 'application/vnd.api+json; charset=utf-8'],
    [
      'it with an extension',
      'application/vnd.api+json; ext="https://example.com/e"'
    ],
    [
      'it with a parameter, even beside any media type',
      'application/vnd.api+json; charset=utf-8, */*'
    ],
    ['only other media types', 'application/json, text/html'],
    [
      'it with a weight of nothing, even beside any media type',
      'application/vnd.api+json;q=0, */*'
    ],
    ['any media type with a weight of nothing', 'text/html, */*;q=0']
  ])('refuses %s', (_case, accept) => {
    expect(acceptsJsonApi(accept)).toBe(false)
  })
})

describe('hasUnsupportedParameter', () => {
  it.each([
    ['no content type', undefined],
    ['the JSON:API media type', 'application/vnd.api+json'],
    ['another media type with a parameter', 'application/json; charset=utf-8'],
    [
      'it with a profile',
      'application/vnd.api+json;profile="https://example.com/a"'
    ]
  ])('lets through %s', (_case, contentType) => {
    expect(hasUnsupportedParameter(contentType)).toBe(false)
  })

  it.each([
    ['a charset', 'application/vnd.api+json; charset=utf-8'],
    ['a charset after a q', 'application/vnd.api+json; q=1; charset=utf-8'],
    ['an extension', 'application/vnd.api+json; ext="https://example.com/e"']
  ])('finds %s', (_case, contentType) => {
    expect(hasUnsupportedParameter(contentType)).toBe(true)
  })
})

describe('jsonApiErrorsSchema', () => {
  it('accepts an error with meta', () => {
    const { error } = jsonApiErrorsSchema.validate({
      errors: [
        {
          status: '409',
          code: 'summary-log-uploads-closed',
          title: 'Summary log uploads for this year have closed',
          meta: { reason: 'deadlinePassed', period: { to: '2027-02-27' } }
        }
      ]
    })

    expect(error).toBeUndefined()
  })
})

describe('invalidRequestRefusal', () => {
  const server = Hapi.server()

  beforeAll(async () => {
    server.route({
      method: 'GET',
      path: '/things/{year}',
      options: {
        validate: validatedByJoi(
          {
            params: Joi.object({ year: Joi.number().required() }),
            query: noQuerySchema
          },
          invalidRequestRefusal('The path does not name a thing')
        )
      },
      handler: () => 'a thing'
    })
    server.ext('onPreResponse', (request, h) =>
      Boom.isBoom(request.response)
        ? h
            .response(request.response.data)
            .code(request.response.output.statusCode)
        : h.continue
    )
    await server.initialize()
  })

  afterAll(() => server.stop())

  it('refuses a path that names nothing with 400 invalid-path and its title', async () => {
    const response = await server.inject('/things/abc')

    expect(response.statusCode).toBe(400)
    expect(JSON.parse(response.payload)).toEqual({
      errors: [
        {
          status: '400',
          code: 'invalid-path',
          title: 'The path does not name a thing',
          detail: '"year" must be a number'
        }
      ]
    })
  })

  it('refuses a query parameter with 400 unsupported-parameter naming it', async () => {
    const response = await server.inject('/things/2026?include=thing')

    expect(response.statusCode).toBe(400)
    expect(JSON.parse(response.payload)).toEqual({
      errors: [
        expect.objectContaining({
          code: 'unsupported-parameter',
          source: { parameter: 'include' }
        })
      ]
    })
  })
})
