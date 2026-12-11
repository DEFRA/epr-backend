import { documentFor } from './split-by-audience.js'

const schemaRef = (name) => ({
  $ref: `#/components/schemas/${encodeURIComponent(name)}`
})
const altRef = (name) => ({ $ref: `#/x-alt-definitions/${name}` })

const document = {
  openapi: '3.0.0',
  info: { title: 'Everything', version: '1' },
  paths: {
    '/prns': {
      get: { responses: { 200: { schema: schemaRef('PrnList') } } },
      post: { requestBody: { schema: schemaRef('Prn Payload') } }
    },
    '/reports': {
      get: { responses: { 200: { schema: schemaRef('Report') } } }
    }
  },
  components: {
    securitySchemes: { Bearer: { type: 'apiKey' } },
    schemas: {
      PrnList: { type: 'array', items: schemaRef('Prn') },
      Prn: { anyOf: [altRef('Issued'), altRef('Cancelled')] },
      'Prn Payload': { type: 'object' },
      Report: { type: 'object' },
      Unused: { type: 'object' },
      User: { type: 'object' }
    }
  },
  'x-alt-definitions': {
    Issued: { type: 'object' },
    Cancelled: { type: 'object', properties: { by: schemaRef('User') } },
    Orphan: { type: 'object' }
  }
}

const isExternal = (method, path) => method === 'get' && path === '/prns'
const external = { title: 'RPD', isFor: isExternal }

describe('documentFor', () => {
  it('keeps only the operations the audience is for', () => {
    const result = documentFor(document, external)

    expect(result.paths).toEqual({
      '/prns': { get: document.paths['/prns'].get }
    })
  })

  it('keeps the schemas and union shapes those operations use, however deep', () => {
    const result = documentFor(document, external)

    expect(Object.keys(result.components.schemas)).toEqual([
      'PrnList',
      'Prn',
      'User'
    ])
    expect(Object.keys(result['x-alt-definitions'])).toEqual([
      'Issued',
      'Cancelled'
    ])
  })

  it('drops schemas no remaining operation uses, matching encoded names', () => {
    const result = documentFor(document, {
      title: 'Internal',
      isFor: (method, path) => !isExternal(method, path)
    })

    expect(result.paths['/prns']).toEqual({
      post: document.paths['/prns'].post
    })
    expect(Object.keys(result.components.schemas)).toEqual([
      'Prn Payload',
      'Report'
    ])
    expect(result['x-alt-definitions']).toEqual({})
  })

  it('titles the document for its audience and keeps everything else', () => {
    const result = documentFor(document, external)

    expect(result.info).toEqual({ title: 'RPD', version: '1' })
    expect(result.openapi).toBe('3.0.0')
    expect(result.components.securitySchemes).toEqual(
      document.components.securitySchemes
    )
  })
})
