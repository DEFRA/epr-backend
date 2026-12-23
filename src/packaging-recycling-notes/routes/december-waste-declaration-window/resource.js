import Joi from 'joi'

import {
  DECEMBER_WASTE_DECLARATION_WINDOW_CLOSED_REASON,
  DECEMBER_WASTE_DECLARATION_WINDOW_STATUS
} from '#packaging-recycling-notes/domain/december-waste-window.js'
import { prnWindowDocumentSchema } from '../prn-window.js'

/**
 * @import { PrnWindowResource } from '../prn-window.js'
 */

const RESOURCE_TYPE = 'decemberWasteDeclarationWindows'

/** @type {PrnWindowResource} */
export const decemberWasteDeclarationWindowResource = {
  type: RESOURCE_TYPE,
  segment: 'december-waste-declaration-window',
  responseSchema: prnWindowDocumentSchema({
    name: 'DecemberWasteDeclarationWindow',
    type: RESOURCE_TYPE,
    statuses: DECEMBER_WASTE_DECLARATION_WINDOW_STATUS,
    closedReasons: DECEMBER_WASTE_DECLARATION_WINDOW_CLOSED_REASON,
    period: Joi.object({
      from: Joi.string().isoDate().required(),
      to: Joi.string().isoDate().required(),
      closesAt: Joi.string().isoDate().required()
    })
      .required()
      .label('DecemberWasteDeclarationPeriod')
  })
}
