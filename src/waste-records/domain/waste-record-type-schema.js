import Joi from 'joi'

import { WASTE_RECORD_TYPE } from './model.js'

export const wasteRecordTypeSchema = Joi.string().valid(
  ...Object.values(WASTE_RECORD_TYPE)
)
