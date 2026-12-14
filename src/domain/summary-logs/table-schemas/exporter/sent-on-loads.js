import {
  createSentOnLoadsSchema,
  SENT_ON_LOADS_CHARACTER_LIMITS_2027,
  withCharacterLimits
} from '../shared/index.js'
import { SENT_ON_LOADS_FIELDS as FIELDS, ROW_ID_MINIMUMS } from './fields.js'
import { WASTE_RECORD_TYPE } from '#waste-records/index.js'
import { createRowTransformer } from '#domain/summary-logs/table-schemas/shared/create-row-transformer.js'
import { PROCESSING_TYPES } from '#domain/summary-logs/meta-fields.js'

/**
 * Table schema for SENT_ON_LOADS (EXPORTER)
 *
 * Tracks waste sent on from exporters to other facilities.
 * Does not contribute to waste balance.
 */
export const SENT_ON_LOADS = {
  ...createSentOnLoadsSchema(
    ROW_ID_MINIMUMS.SENT_ON_LOADS,
    createRowTransformer({
      wasteRecordType: WASTE_RECORD_TYPE.SENT_ON,
      processingType: PROCESSING_TYPES.EXPORTER,
      rowIdField: FIELDS.ROW_ID
    })
  )
}

export const SENT_ON_LOADS_2027 = withCharacterLimits(
  SENT_ON_LOADS,
  SENT_ON_LOADS_CHARACTER_LIMITS_2027
)
