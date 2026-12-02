import { describe, expect, it } from 'vitest'

import { acceptsJsonApi, hasUnsupportedParameter } from './json-api.js'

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
    ['only other media types', 'application/json, text/html']
  ])('refuses %s', (_case, accept) => {
    expect(acceptsJsonApi(accept)).toBe(false)
  })
})

describe('hasUnsupportedParameter', () => {
  it.each([
    ['no content type', undefined],
    ['the JSON:API media type', 'application/vnd.api+json'],
    [
      'it with a profile',
      'application/vnd.api+json;profile="https://example.com/a"'
    ]
  ])('lets through %s', (_case, contentType) => {
    expect(hasUnsupportedParameter(contentType)).toBe(false)
  })

  it.each([
    ['a charset', 'application/vnd.api+json; charset=utf-8'],
    ['an extension', 'application/vnd.api+json; ext="https://example.com/e"']
  ])('finds %s', (_case, contentType) => {
    expect(hasUnsupportedParameter(contentType)).toBe(true)
  })
})
