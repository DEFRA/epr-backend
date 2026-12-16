import org1 from '#data/fixtures/common/epr-organisations/sample-organisation-1.json' with { type: 'json' }
import Jwt from '@hapi/jwt'
import { generateKeyPairSync, randomUUID } from 'crypto'

const VALID_DEFRA_AUDIENCE = 'test-defra'
export const VALID_TOKEN_CONTACT_ID = randomUUID()
export const USER_PRESENT_IN_ORG1_EMAIL = org1.submitterContactDetails.email
const USER_ABSENT_IN_ORG1_EMAIL = 'random@email.com'
const VALID_TOKEN_CURRENT_RELATIONSHIP = randomUUID()
export const COMPANY_1_ID = randomUUID()
export const COMPANY_1_NAME = 'Lost Ark Adventures Ltd'
export const COMPANY_2_ID = randomUUID()
const DEFRA_TOKEN_SECOND_RELATIONSHIP_ID = randomUUID()
const VALID_TOKEN_RELATIONSHIPS = [
  `${VALID_TOKEN_CURRENT_RELATIONSHIP}:${COMPANY_1_ID}:${COMPANY_1_NAME}`,
  `${DEFRA_TOKEN_SECOND_RELATIONSHIP_ID}:${COMPANY_2_ID}:Company 2 Name`
]
const INVALID_TOKEN_RELATIONSHIPS = [
  `${DEFRA_TOKEN_SECOND_RELATIONSHIP_ID}:${COMPANY_2_ID}:Company 2 Name`
]

// Generate key pair once at module load time
// @ts-ignore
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

/** @type {import('crypto').JsonWebKey & {kid: string, use: string, alg: string}} */
export const publicKey = {
  // @ts-ignore - keyPair.publicKey is JsonWebKey but spread causes type issues
  ...keyPair.publicKey,

  // Add JWKS-required fields to the public key
  kid: 'test-key-id',
  use: 'sig',
  alg: 'RS256'
}

/** @type {import('../../src/common/helpers/auth/types.js').DefraIdTokenPayload} */
export const userPresentInOrg1DefraIdTokenPayload = {
  contactId: VALID_TOKEN_CONTACT_ID,
  email: USER_PRESENT_IN_ORG1_EMAIL,
  firstName: 'John',
  lastName: 'Doe',
  iss: `https://dcidmtest.b2clogin.com/DCIDMTest.onmicrosoft.com/v2.0`,
  aud: VALID_DEFRA_AUDIENCE,
  currentRelationshipId: VALID_TOKEN_CURRENT_RELATIONSHIP,
  relationships: VALID_TOKEN_RELATIONSHIPS,
  exp: new Date().getTime() / 1000 + 3600,
  iat: new Date().getTime() / 1000,
  nbf: new Date().getTime() / 1000
}

const ONE_HOUR_IN_SECONDS = 3600

/**
 * Valid from now for an hour, read when the token is made, so a test that
 * fakes the clock gets a token valid at its faked time.
 */
const validFromNow = () => {
  const issuedAt = Math.floor(Date.now() / 1000)
  return {
    iat: issuedAt,
    nbf: issuedAt,
    exp: issuedAt + ONE_HOUR_IN_SECONDS
  }
}

/** @type {import('../../src/common/helpers/auth/types.js').DefraIdTokenPayload} */
const userAbsentInOrg1DefraIdTokenPayload = {
  ...userPresentInOrg1DefraIdTokenPayload,
  email: USER_ABSENT_IN_ORG1_EMAIL,
  contactId: randomUUID(),
  firstName: 'Absent',
  lastName: 'User'
}

/** @type {{key: string, algorithm: 'RS256'}} */
const validJwtSecretObject = { key: privateKey, algorithm: 'RS256' }
const validGenerateTokenOptions = { header: { kid: publicKey.kid } }

const generateValidDefraIdToken = (tokenPayload) => {
  const mockDefraIdToken = Jwt.token.generate(
    tokenPayload,
    validJwtSecretObject,
    validGenerateTokenOptions
  )

  return mockDefraIdToken
}

/**
 * @typedef {{
 *  contactId?: string
 *  email?: string
 *  firstName?: string
 *  lastName?: string
 *  currentRelationshipId?: string
 *  relationships?: string[]
 * }} TokenOverrides
 *
 * Token generation, so tests can specify token contents (instead of coupling to the default values declared in this file)
 *
 * @param {TokenOverrides} overrides
 * @returns
 */
export const generateValidTokenWith = (overrides = {}) =>
  generateValidDefraIdToken({
    ...userPresentInOrg1DefraIdTokenPayload,
    ...validFromNow(),
    ...overrides
  })

// Generate a different key pair to create an invalid signature
// @ts-ignore - @types/node is missing generateKeyPairSync overloads for jwk format
const wrongKeyPair = generateKeyPairSync('rsa', {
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

const generateDefraIdTokenWithWrongSignature = () => {
  const mockDefraIdToken = Jwt.token.generate(
    { ...userPresentInOrg1DefraIdTokenPayload, ...validFromNow() },
    { key: wrongKeyPair.privateKey, algorithm: 'RS256' },
    validGenerateTokenOptions
  )

  return mockDefraIdToken
}

const generateDefraIdTokenWithWrongAudience = () => {
  const mockDefraIdToken = Jwt.token.generate(
    {
      ...userPresentInOrg1DefraIdTokenPayload,
      ...validFromNow(),
      aud: 'random-wrong-audience'
    },
    validJwtSecretObject,
    validGenerateTokenOptions
  )

  return mockDefraIdToken
}

const generateDefraIdTokenWithWrongIssuer = () => {
  const mockDefraIdToken = Jwt.token.generate(
    {
      ...userPresentInOrg1DefraIdTokenPayload,
      ...validFromNow(),
      iss: `https://wrong-issuer.com/v2.0`
    },
    validJwtSecretObject,
    validGenerateTokenOptions
  )

  return mockDefraIdToken
}

const generateDefraIdTokenForUnknownButAuthorisedUser = () => {
  const mockDefraIdToken = Jwt.token.generate(
    {
      ...userPresentInOrg1DefraIdTokenPayload,
      ...validFromNow(),
      id: 'unknownId',
      email: 'unknown.email@example.com'
    },
    validJwtSecretObject,
    validGenerateTokenOptions
  )

  return mockDefraIdToken
}

const generateDefraIdTokenForUnauthorisedUser = () => {
  const mockDefraIdToken = Jwt.token.generate(
    {
      ...userPresentInOrg1DefraIdTokenPayload,
      ...validFromNow(),
      id: 'unknownId',
      email: 'unknown.email@example.com',
      currentRelationshipId: DEFRA_TOKEN_SECOND_RELATIONSHIP_ID,
      relationships: INVALID_TOKEN_RELATIONSHIPS
    },
    validJwtSecretObject,
    validGenerateTokenOptions
  )

  return mockDefraIdToken
}

const generateDefraIdTokenWithoutRelationship = () => {
  const {
    currentRelationshipId: _c,
    relationships: _r,
    ...restPayload
  } = userPresentInOrg1DefraIdTokenPayload
  const mockDefraIdToken = Jwt.token.generate(
    {
      ...restPayload,
      ...validFromNow(),
      iss: `https://wrong-issuer.com/v2.0`
    },
    validJwtSecretObject,
    validGenerateTokenOptions
  )

  return mockDefraIdToken
}

export const defraIdMockAuthTokens = {
  get validToken() {
    return generateValidTokenWith()
  },
  get absentUserToken() {
    return generateValidDefraIdToken({
      ...userAbsentInOrg1DefraIdTokenPayload,
      ...validFromNow()
    })
  },
  get wrongSignatureToken() {
    return generateDefraIdTokenWithWrongSignature()
  },
  get wrongIssuerToken() {
    return generateDefraIdTokenWithWrongIssuer()
  },
  get wrongAudienceToken() {
    return generateDefraIdTokenWithWrongAudience()
  },
  get missingRelationshipToken() {
    return generateDefraIdTokenWithoutRelationship()
  },
  get unknownUnauthorisedUserToken() {
    return generateDefraIdTokenForUnauthorisedUser()
  },
  get unknownButAuthorisedUserToken() {
    return generateDefraIdTokenForUnknownButAuthorisedUser()
  }
}
