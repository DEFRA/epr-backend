import { toYear } from '#common/helpers/dates/year.js'
import { PROCESSING_TYPES } from '#domain/summary-logs/meta-fields.js'

import { RECEIVED_LOADS_FOR_EXPORT_HEADINGS_2026 } from './exporter/received-loads-for-export-headings.js'
import { LOADS_EXPORTED_HEADINGS_2026 } from './exporter-registered-only/loads-exported-headings.js'
import { tableSchemasOf } from './index.js'

describe.each([
  [
    PROCESSING_TYPES.EXPORTER,
    'RECEIVED_LOADS_FOR_EXPORT',
    RECEIVED_LOADS_FOR_EXPORT_HEADINGS_2026
  ],
  [
    PROCESSING_TYPES.EXPORTER_REGISTERED_ONLY,
    'LOADS_EXPORTED',
    LOADS_EXPORTED_HEADINGS_2026
  ]
])('2026 %s %s headings', (processingType, tableName, headings) => {
  it('names only columns of the 2026 table', () => {
    const { requiredHeaders } = tableSchemasOf(toYear(2026), processingType)[
      tableName
    ]

    expect(requiredHeaders).toEqual(
      expect.arrayContaining(Object.keys(headings))
    )
  })

  it.each(Object.values(headings))('gives "%s" on one line', (heading) => {
    expect(heading).toBe(heading.replaceAll(/\s+/g, ' ').trim())
  })
})
