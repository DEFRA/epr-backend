import Joi from 'joi'

import { personSchema } from './report-resource.js'

const timestamp = () => Joi.string().isoDate()

const summaryLogReferenceSchema = Joi.object({
  summaryLogId: Joi.string().allow(null).required(),
  fileId: Joi.string().required(),
  submittedAt: timestamp().allow(null).required()
})

const restatingSummaryLogSchema = Joi.object({
  summaryLogId: Joi.string().allow(null).required(),
  fileId: Joi.string().required()
})

const flaggedBecauseSchema = Joi.object({
  closedPeriodRestated: Joi.object({
    uploadedAt: timestamp().required(),
    summaryLog: restatingSummaryLogSchema.required()
  }),
  operatorRequested: Joi.object({
    requestedAt: timestamp().required(),
    requestedBy: personSchema.required()
  })
})
  .min(1)
  .required()

const rowDifferenceSchema = Joi.object({
  rowId: Joi.string().required(),
  wasteRecordType: Joi.string().required(),
  change: Joi.string()
    .valid('added', 'removed', 'movedIn', 'movedOut', 'changed')
    .required(),
  fields: Joi.array()
    .items(
      Joi.object({
        field: Joi.string().required(),
        before: Joi.any().required(),
        after: Joi.any().required()
      }).label('FieldDifference')
    )
    .required()
}).label('RowDifference')

const sectionSchema = Joi.array().items(rowDifferenceSchema)

const sourcesSchema = {
  reportSource: summaryLogReferenceSchema.allow(null).required(),
  latest: summaryLogReferenceSchema.allow(null).required()
}

const changesSinceSubmissionSchema = Joi.alternatives()
  .try(
    Joi.object({
      ...sourcesSchema,
      changedFields: Joi.array().items(Joi.string()).required(),
      sections: Joi.object({
        wasteReceived: sectionSchema,
        wasteExported: sectionSchema,
        wasteRepatriated: sectionSchema,
        wasteSentOn: sectionSchema
      }).required()
    }).label('ComparedChangesSinceSubmission'),
    Joi.object({
      ...sourcesSchema,
      cannotCompare: Joi.string().required()
    }).label('UncomparableChangesSinceSubmission')
  )
  .required()

export const resubmissionReasonsSchema = Joi.object({
  flaggedBecause: flaggedBecauseSchema,
  resubmittedAt: timestamp().allow(null).required(),
  changesSinceSubmission: changesSinceSubmissionSchema
}).label('ResubmissionReasons')
