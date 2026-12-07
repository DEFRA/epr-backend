import Boom from '@hapi/boom'

import { externalAccreditationSchema } from './schema.js'

/** @import { ExternalAccreditation } from '#organisation-read-model/domain/model.js' */

/** How the store's refusal of an accreditation begins. */
export const INVALID_EXTERNAL_ACCREDITATION = 'Invalid external accreditation'

/**
 * @param {ExternalAccreditation} accreditation
 * @returns {ExternalAccreditation}
 */
export const validateExternalAccreditation = (accreditation) => {
  const { error, value } = externalAccreditationSchema.validate(accreditation, {
    abortEarly: false
  })

  if (error) {
    const details = error.details.map((d) => d.message).join('; ')
    throw Boom.badData(`${INVALID_EXTERNAL_ACCREDITATION}: ${details}`)
  }

  return value
}
