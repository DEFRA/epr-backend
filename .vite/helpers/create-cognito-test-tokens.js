/** @import { CognitoAccessTokenPayload } from '#common/helpers/auth/types.js' */
/** @import { JsonWebKey } from 'node:crypto' */

import Jwt from '@hapi/jwt'
import { generateKeyPairSync } from 'node:crypto'

/** @type {{ publicKey: JsonWebKey, privateKey: string }} */
// @ts-expect-error @types/node is missing generateKeyPairSync overloads for jwk format
const keyPair = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: {
    type: 'spki',
    format: 'jwk'
  },
  privateKeyEncoding: {
    type: 'pkcs8',
    format: 'pem'
  }
})

const privateKey = keyPair.privateKey

const kid = 'test-cognito-key-id'

export const testPublicKey = {
  ...keyPair.publicKey,
  kid,
  use: 'sig',
  alg: 'RS256'
}

/** @type {{key: string, algorithm: 'RS256'}} */
const jwtSecret = { key: privateKey, algorithm: 'RS256' }
const generateTokenOptions = { header: { kid } }

/** @returns {number} */
const nowInSeconds = () => Math.floor(Date.now() / 1000)

const ONE_HOUR = 3600

/** @param {string} clientId @returns {Required<CognitoAccessTokenPayload>} */
const baseCognitoClaims = (clientId) => ({
  iss: 'https://cognito-idp.eu-west-2.amazonaws.com/eu-west-2_test',
  sub: clientId,
  exp: nowInSeconds() + ONE_HOUR,
  iat: nowInSeconds(),
  jti: '00000000-0000-0000-0000-000000000000',
  scope: 'epr-backend-resource-srv/access',
  auth_time: 1734387454,
  client_id: clientId,
  token_use: /** @type {const} */ ('access'),
  version: 2
})

/** @param {string} [clientId] @param {Partial<CognitoAccessTokenPayload>} [claimOverrides] @returns {string} */
export const generateExternalApiToken = (
  clientId = 'stub-client-id',
  claimOverrides = {}
) =>
  Jwt.token.generate(
    { ...baseCognitoClaims(clientId), ...claimOverrides },
    jwtSecret,
    generateTokenOptions
  )

/** @returns {string} */
export const generateExternalApiTokenWithoutClientId = () => {
  const { client_id: _, ...claims } = baseCognitoClaims('to-ignore')
  return Jwt.token.generate(claims, jwtSecret, generateTokenOptions)
}
