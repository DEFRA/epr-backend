import { createHmac } from 'node:crypto'

/**
 * The text of a header as Reg Accred reads it, which is as UTF-8.
 *
 * @param {{ get: (name: string) => string | null }} headers
 * @param {string} name
 */
export const headerText = (headers, name) =>
  Buffer.from(headers.get(name) ?? '', 'latin1').toString('utf8')

/**
 * The CDP v3 signature for the given headers, as Reg Accred checks it.
 *
 * @param {{ get: (name: string) => string | null }} headers
 * @param {string} sharedSecret
 */
export const expectedSignature = (headers, sharedSecret) =>
  createHmac('sha256', sharedSecret)
    .update(
      [
        'v3',
        headers.get('x-cdp-client-id'),
        headerText(headers, 'x-cdp-user-id'),
        headerText(headers, 'x-cdp-user-name'),
        headers.get('x-cdp-auth-timestamp'),
        headers.get('x-cdp-auth-nonce')
      ].join('\n')
    )
    .digest('base64')
