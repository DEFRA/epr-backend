import Joi from 'joi'

export const wasteBalanceSchema = Joi.object({
  amount: Joi.number().required(),
  availableAmount: Joi.number().required(),
  // Present only when the accreditation holds a separate December portion.
  decemberAmount: Joi.number(),
  decemberAvailableAmount: Joi.number(),
  // The part of decemberAvailableAmount below a whole tonne, which no PRN can
  // draw on its own.
  decemberPartTonne: Joi.number(),
  // Present only when the accreditation holds a separate December portion.
  nonDecemberAvailableAmount: Joi.number()
}).label('WasteBalance')
