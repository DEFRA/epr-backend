import { describe, expect, it } from 'vitest'

import {
  acceptsJsonApi,
  assertHasNoId,
  assertResourceType,
  assertSetsNone,
  hasUnsupportedParameter,
  jsonApiErrorsSchema
} from './json-api.js'

/** @param {() => void} refuse */
const refusalOf = (refuse) => {
  try {
    refuse()
  } catch (failure) {
    return {
      statusCode: failure.output.statusCode,
      errors: failure.data.errors
    }
  }
  throw new Error('Expected a refusal')
}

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

describe('assertResourceType', () => {
  it('passes a resource of the type the route takes', () => {
    expect(() =>
      assertResourceType(
        { type: 'wasteBalanceTransfers' },
        'wasteBalanceTransfers'
      )
    ).not.toThrow()
  })

  it('refuses a resource of another type with 409 type-mismatch', () => {
    expect(
      refusalOf(() =>
        assertResourceType({ type: 'prns' }, 'wasteBalanceTransfers')
      )
    ).toEqual({
      statusCode: 409,
      errors: [
        {
          status: '409',
          code: 'type-mismatch',
          title: "The resource's type must be wasteBalanceTransfers",
          source: { pointer: '/data/type' }
        }
      ]
    })
  })
})

describe('assertHasNoId', () => {
  it('passes a resource with no id', () => {
    expect(() =>
      assertHasNoId({}, 'The server gives a transfer its id')
    ).not.toThrow()
  })

  it('refuses a client-set id with 403 client-generated-id', () => {
    expect(
      refusalOf(() =>
        assertHasNoId({ id: 'mine' }, 'The server gives a transfer its id')
      )
    ).toEqual({
      statusCode: 403,
      errors: [
        {
          status: '403',
          code: 'client-generated-id',
          title: 'The server gives a transfer its id',
          source: { pointer: '/data/id' }
        }
      ]
    })
  })
})

describe('assertSetsNone', () => {
  it('passes attributes that set none of the names', () => {
    expect(() => assertSetsNone({ kind: 'a' }, ['from', 'to'])).not.toThrow()
  })

  it('refuses with 403 read-only-attribute for each name set', () => {
    expect(
      refusalOf(() =>
        assertSetsNone({ kind: 'a', from: 'x', to: 'y' }, ['from', 'to'])
      )
    ).toEqual({
      statusCode: 403,
      errors: ['from', 'to'].map((name) => ({
        status: '403',
        code: 'read-only-attribute',
        title: 'A client cannot set this attribute',
        source: { pointer: `/data/attributes/${name}` }
      }))
    })
  })
})
