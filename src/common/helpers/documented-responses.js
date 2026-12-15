import { StatusCodes } from 'http-status-codes'

/** hapi-swagger `responses` for a route that answers 204 with no body. */
export const noContentResponse = {
  [StatusCodes.NO_CONTENT]: { description: 'No content' }
}

/** hapi-swagger `responses` for a route that answers 202 with no body. */
export const acceptedWithNoBodyResponse = {
  [StatusCodes.ACCEPTED]: { description: 'Accepted, with no body' }
}

/** hapi-swagger `responses` for a route that answers 201 with no body. */
export const storedWithNoContentResponse = {
  [StatusCodes.CREATED]: { description: 'Stored, no content' }
}
