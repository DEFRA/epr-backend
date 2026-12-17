import Joi from 'joi'
import {
  TONNAGE_MONITORING_MATERIALS,
  WASTE_PROCESSING_TYPE
} from '#domain/organisations/model.js'
import { capitalize } from '#common/helpers/formatters.js'

const WASTE_PROCESSING_TYPES = Object.values(WASTE_PROCESSING_TYPE).map(
  (type) => capitalize(type)
)

const monthTonnageSchema = Joi.object({
  month: Joi.string()
    .valid(
      'Jan',
      'Feb',
      'Mar',
      'Apr',
      'May',
      'Jun',
      'Jul',
      'Aug',
      'Sep',
      'Oct',
      'Nov',
      'Dec'
    )
    .label('TonnageMonitoringMonth')
    .required(),
  tonnage: Joi.number().required()
}).label('MonthTonnage')

const START_YEAR = 2026
const MAX_YEAR = 2100
const materialTonnageSchema = Joi.object({
  material: Joi.string()
    .valid(...TONNAGE_MONITORING_MATERIALS)
    .label('TonnageMonitoringMaterial')
    .required(),
  year: Joi.number().integer().min(START_YEAR).max(MAX_YEAR).required(),

  type: Joi.string()
    .valid(...WASTE_PROCESSING_TYPES)
    .label('TonnageMonitoringType')
    .required(),
  months: Joi.array()
    .items(monthTonnageSchema)
    .min(1)
    .label('MonthTonnages')
    .required()
}).label('MaterialTonnage')

export const tonnageMonitoringResponseSchema = Joi.object({
  generatedAt: Joi.string().isoDate().required(),
  materials: Joi.array()
    .items(materialTonnageSchema)
    .label('MaterialTonnages')
    .required(),
  total: Joi.number().required()
}).label('TonnageMonitoringResponse')
