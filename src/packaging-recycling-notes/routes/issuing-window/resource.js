import Joi from 'joi'

import {
  PRN_ISSUING_WINDOW_CLOSED_REASON,
  PRN_ISSUING_WINDOW_STATUS
} from '#packaging-recycling-notes/domain/issuing-window.js'
import { prnWindowDocumentSchema } from '../prn-window.js'

/**
 * @import { PrnWindowResource } from '../prn-window.js'
 */

const RESOURCE_TYPE = 'prnIssuingWindows'

/** @type {PrnWindowResource} */
export const prnIssuingWindowResource = {
  type: RESOURCE_TYPE,
  segment: 'issuing-window',
  responseSchema: prnWindowDocumentSchema({
    name: 'PrnIssuingWindow',
    type: RESOURCE_TYPE,
    statuses: PRN_ISSUING_WINDOW_STATUS,
    closedReasons: PRN_ISSUING_WINDOW_CLOSED_REASON,
    period: Joi.object({
      to: Joi.string().isoDate().required(),
      closesAt: Joi.string().isoDate().required()
    })
      .required()
      .label('PrnIssuingPeriod')
  })
}
