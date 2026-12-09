import { RECEIVED_LOADS_FOR_EXPORT_2027 } from '#domain/summary-logs/table-schemas/exporter/received-loads-for-export.js'
import { LOADS_EXPORTED_2027 } from '#domain/summary-logs/table-schemas/exporter-registered-only/loads-exported.js'

import { whyIncomplete } from './why-incomplete.js'

describe('whyIncomplete', () => {
  describe('accredited', () => {
    const { linking } = RECEIVED_LOADS_FOR_EXPORT_2027

    it.each([
      [
        'refused and not exported',
        { WAS_THE_WASTE_REFUSED: 'Yes' },
        'Refused or stopped, not yet repatriated'
      ],
      [
        'stopped after export',
        { DATE_OF_EXPORT: '2026-06-01', WAS_THE_WASTE_STOPPED: 'yes ' },
        'Refused or stopped, not yet repatriated'
      ],
      [
        'refused and stopped answered No, not exported',
        { WAS_THE_WASTE_REFUSED: 'No', WAS_THE_WASTE_STOPPED: 'No' },
        'Not yet exported'
      ],
      [
        'with a tonnage exported but no date of export',
        { TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED: 12 },
        'Not yet exported'
      ],
      [
        'exported',
        { DATE_OF_EXPORT: '2026-06-01' },
        'Not yet received by overseas reprocessor'
      ]
    ])('gives the reason for a load %s', (_, row, reason) => {
      expect(whyIncomplete(linking, row)).toBe(reason)
    })
  })

  describe('registered-only', () => {
    const { linking } = LOADS_EXPORTED_2027

    it.each([
      [
        'refused',
        { WAS_THE_WASTE_REFUSED: 'Yes', WAS_THE_WASTE_STOPPED: 'No' },
        'Refused or stopped, not yet repatriated'
      ],
      [
        'stopped, with refused left blank',
        { WAS_THE_WASTE_STOPPED: 'Yes' },
        'Refused or stopped, not yet repatriated'
      ],
      [
        'with neither answered',
        {
          WAS_THE_WASTE_REFUSED: 'Choose option',
          WAS_THE_WASTE_STOPPED: 'Choose option'
        },
        'Refused or stopped not recorded'
      ],
      [
        'with only refused answered No',
        { WAS_THE_WASTE_REFUSED: 'No' },
        'Refused or stopped not recorded'
      ]
    ])('gives the reason for a load %s', (_, row, reason) => {
      expect(whyIncomplete(linking, row)).toBe(reason)
    })
  })
})
