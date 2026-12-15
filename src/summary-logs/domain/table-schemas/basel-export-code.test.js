import { everyTemplateTable } from './index.js'

const baselTables = everyTemplateTable().filter(
  ({ schema }) =>
    'BASEL_EXPORT_CODE' in (schema.validationSchema.describe().keys ?? {})
)

describe('BASEL_EXPORT_CODE', () => {
  it.each(
    baselTables.map(({ processingType, year, tableName, schema }) => [
      `${processingType} ${year} ${tableName}`,
      schema
    ])
  )("accepts 'Aluminium - unlisted' on %s", (_, schema) => {
    const { error } = schema.validationSchema.validate({
      BASEL_EXPORT_CODE: 'Aluminium - unlisted'
    })
    expect(error).toBeUndefined()
  })
})
