import { createHmac, randomBytes } from 'node:crypto'

/**
 * @typedef {{
 *   baseUrl: string
 *   clientId: string
 *   sharedSecret: string
 *   accreditationsPageSize: number
 * }} RegAccredApiConfig
 */

/**
 * The person a request to Reg Accred is made for.
 *
 * @typedef {{ id: string, name: string }} RegAccredUser
 */

/**
 * The header value that carries the text as UTF-8, which is how Reg Accred
 * reads it. `fetch` sends each character of a header as one byte.
 *
 * @param {string} text
 */
const utf8HeaderValue = (text) => Buffer.from(text, 'utf8').toString('latin1')

/**
 * The CDP v3 HMAC headers Reg Accred authenticates callers with, naming the
 * user where the request is made for one.
 *
 * @param {Pick<RegAccredApiConfig, 'clientId' | 'sharedSecret'>} config
 * @param {{ user?: RegAccredUser, now?: () => Date, newNonce?: () => string }} [options]
 * @returns {Record<string, string>}
 */
export const signedHeaders = (
  { clientId, sharedSecret },
  {
    user,
    now = () => new Date(),
    newNonce = () => randomBytes(16).toString('base64')
  } = {}
) => {
  // yyyy-MM-ddTHH:mm:ssZ (no milliseconds)
  const timestamp = now()
    .toISOString()
    .replace(/\.\d{3}Z$/, 'Z')
  const nonce = newNonce()
  const payload = [
    'v3',
    clientId,
    user?.id ?? '',
    user?.name ?? '',
    timestamp,
    nonce
  ].join('\n')
  const signature = createHmac('sha256', sharedSecret)
    .update(payload)
    .digest('base64')

  return {
    ...(user && {
      'x-cdp-user-id': utf8HeaderValue(user.id),
      'x-cdp-user-name': utf8HeaderValue(user.name)
    }),
    'x-cdp-client-id': clientId,
    'x-cdp-auth-timestamp': timestamp,
    'x-cdp-auth-nonce': nonce,
    'x-cdp-auth-signature': signature
  }
}

/**
 * How long one request to Reg Accred may take before it is abandoned. Without
 * it a slow Reg Accred holds the caller for undici's 300 second default.
 */
export const REG_ACCRED_REQUEST_TIMEOUT_MS = 10_000

/**
 * The options a request to Reg Accred is sent with: signed, asking for JSON,
 * and abandoned after `timeoutMs`.
 *
 * @param {RegAccredApiConfig} config
 * @param {number} [timeoutMs]
 * @returns {RequestInit}
 */
export const regAccredRequestOptions = (
  config,
  timeoutMs = REG_ACCRED_REQUEST_TIMEOUT_MS
) => ({
  headers: { accept: 'application/json', ...signedHeaders(config) },
  signal: AbortSignal.timeout(timeoutMs)
})
