/**
 * OpenAPI
 *
 * The service's OpenAPI document. Its README names the module's entry points.
 *
 * @module openapi
 */

/** The authentication schemes the document names, as hapi-swagger takes them. */
export const securitySchemes = {
  Bearer: {
    type: 'apiKey',
    name: 'Authorization',
    in: 'header',
    description: 'Enter your Bearer token in the format: Bearer {token}'
  },
  Basic: { type: 'http', scheme: 'basic' },
  UploadCallbackSignature: {
    type: 'apiKey',
    name: 'signature',
    in: 'query',
    description:
      'The signature in the callback URL the service gives CDP Uploader'
  }
}

/** The `security` of a route that needs no authentication. */
export const noAuth = []

/** The `security` of a route that takes a Bearer token or Basic auth. */
export const bearerOrBasicAuth = [{ Bearer: [] }, { Basic: [] }]

/** The `security` of a CDP Uploader callback. */
export const uploadCallbackAuth = [{ UploadCallbackSignature: [] }]
