import Joi from 'joi'

import { TONNAGE_MONITORING_MATERIALS } from '#domain/organisations/model.js'
import {
  MERGED_ROWS,
  SEPARATE_ROWS
} from '#market-insights/domain/waste-balance-figures.js'
import {
  byReportingMonth,
  metaSchema,
  operatorCountKeys,
  recordOf,
  reportCountSchema
} from './response-schema.js'

const figureKeys = {
  totalCredited: Joi.number().required(),
  eligibleForWasteBalance: Joi.number().required(),
  sentOnDeductions: Joi.number().required(),
  netCredit: Joi.number().required()
}

/**
 * @param {Joi.ObjectSchema} figuresSchema
 * @param {string} name
 */
const byMaterialAndType = (figuresSchema, name) =>
  recordOf(
    TONNAGE_MONITORING_MATERIALS,
    Joi.alternatives().try(
      recordOf(SEPARATE_ROWS, figuresSchema).label(`${name}SeparateRows`),
      recordOf(MERGED_ROWS, figuresSchema).label(`${name}MergedRows`)
    )
  ).label(name)

const figuresByMaterialSchema = byMaterialAndType(
  Joi.object({ ...figureKeys, ...operatorCountKeys }).label(
    'WasteBalanceFigure'
  ),
  'WasteBalanceFigures'
)

const operatorCountsByMaterialSchema = byMaterialAndType(
  Joi.object(operatorCountKeys).label('WasteBalanceOperatorCount'),
  'WasteBalanceOperatorCounts'
)

/**
 * Response contract for the published UK Waste Balance table. Keyed by
 * reporting month, then material, then row, with the net credit
 * the publication prints alongside the figures it is derived from. Each month
 * says how many monthly reports it was owed and how many have been submitted,
 * and the period carries the sum. That count covers every accredited
 * registration on the register, whatever status its accreditation holds now,
 * matching the loads this table keeps.
 *
 * A material is keyed by `exporter` and `reprocessor`, or by
 * `exporterAndReprocessor` alone where any figure in either of those rows, in
 * any month, comes from fewer than three operators
 * accredited for it. The merged row covers the whole period and sums both
 * accreditation types.
 *
 * Every figure also carries two operator counts, for the regulators to judge
 * whether it would identify an operator. An operator is a business, and
 * counts once however many sites it has, so one with sites in two nations
 * counts once.
 *
 * - `operatorCount` is the operators accredited for the material on some day
 *   of the month, whether or not the net credit includes any of their
 *   tonnage. A suspended operator counts. One whose accreditation stood
 *   cancelled for the whole month does not, even if it sent tonnage on that
 *   month, and neither does one the figures leave out.
 * - `submittingOperatorCount` is the operators whose tonnage the net credit
 *   includes: an eligible load that credits it, or a sent-on load deducted
 *   from it. A load the waste balance ignores, such as one dated while the
 *   accreditation was suspended, adds to the gross credited tonnage only, so
 *   its operator does not count.
 *
 * The period carries each material and row's figures summed
 * across the months served, net credit included. It carries the same two
 * counts for each of those totals. An operator counts once there, however
 * many of those months it contributes to, so a period count is not the sum of
 * the monthly ones.
 */
export const wasteBalanceResponseSchema = Joi.object({
  meta: metaSchema,
  data: Joi.object({
    months: byReportingMonth(
      Joi.object({
        reports: reportCountSchema.required(),
        figures: figuresByMaterialSchema.required()
      }).label('WasteBalanceMonth')
    ),
    period: Joi.object({
      reports: reportCountSchema.required(),
      figures: byMaterialAndType(
        Joi.object(figureKeys).label('WasteBalancePeriodFigure'),
        'WasteBalancePeriodFigures'
      ).required(),
      operatorCounts: operatorCountsByMaterialSchema.required()
    })
      .label('WasteBalancePeriod')
      .required()
  })
    .label('WasteBalanceData')
    .required()
}).label('WasteBalanceResponse')
