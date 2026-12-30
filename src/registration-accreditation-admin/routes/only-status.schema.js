import Joi from 'joi'

/**
 * One end of a status transition. Labelled by its status, so each has its own
 * name in the OpenAPI document.
 *
 * @param {string} status
 */
export const onlyStatus = (status) =>
  Joi.string()
    .valid(status)
    .label(`${status.charAt(0).toUpperCase()}${status.slice(1)}Status`)
    .required()
