import { toYear } from '#common/helpers/dates/year.js'
import {
  toOrganisationNumber,
  toRegistrationNumber
} from '#domain/organisations/numbers.js'

import {
  accreditationIdentifier,
  accreditationRelationshipSchema,
  registrationIdentifier,
  registrationRelationshipSchema
} from './resource-identifiers.js'

const key = {
  organisationNumber: toOrganisationNumber('500001'),
  registrationNumber: toRegistrationNumber('R26ENG0001'),
  year: toYear(2026)
}

describe('relationship schemas', () => {
  it.each([
    [
      'registration',
      registrationRelationshipSchema,
      registrationIdentifier(key)
    ],
    [
      'accreditation',
      accreditationRelationshipSchema,
      accreditationIdentifier(key)
    ]
  ])('accepts a relationship to a %s', (_what, schema, data) => {
    expect(schema.validate({ data }).error).toBeUndefined()
  })

  it.each([
    [
      'registration',
      registrationRelationshipSchema,
      accreditationIdentifier(key)
    ],
    [
      'accreditation',
      accreditationRelationshipSchema,
      registrationIdentifier(key)
    ]
  ])('refuses a %s relationship naming another type', (_what, schema, data) => {
    expect(schema.validate({ data }).error).toBeDefined()
  })
})
