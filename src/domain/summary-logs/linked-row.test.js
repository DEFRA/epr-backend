import Joi from 'joi'

import {
  columnComparisonsOf,
  isFilledInColumn,
  LINKED_COLUMN_CHECK,
  PREVIOUS_YEAR_COMPARISON
} from './linked-row.js'
import { createDateFieldSchema } from './table-schemas/shared/field-schemas.js'

const { SAME, INHERITED, ADDED, CHANGED } = PREVIOUS_YEAR_COMPARISON
const { NONE, EARLIER_YEAR_DATE, VALUE_DIFFERS, MISSING_ON_PREVIOUS_YEAR_ROW } =
  LINKED_COLUMN_CHECK

const table = {
  rowIdField: 'ROW_ID',
  linking: {
    previousYearRowIdField: 'PREVIOUS_YEAR_ROW_ID',
    prefilledOnLinkedRow: { WERE_PRN_OR_PERN_ISSUED_ON_THIS_WASTE: 'No' },
    mayDifferBeforeCorrectionDeadline: ['NET_WEIGHT'],
    answeredLaterOnLinkedRow: ['WAS_THE_WASTE_REFUSED'],
    belongsOnPreviousYearRow: ['SUPPLIER_NAME']
  }
}

describe('linked-row', () => {
  describe('isFilledInColumn', () => {
    it.each([
      { column: 'unnamed', header: null },
      { column: 'EPR marker', header: '__EPR_SKIP_COLUMN' },
      { column: 'Row ID', header: 'ROW_ID' },
      { column: 'Previous year Row ID', header: 'PREVIOUS_YEAR_ROW_ID' }
    ])('keeps the $column column as entered on a linked row', ({ header }) => {
      expect(isFilledInColumn(header, table)).toBe(false)
    })

    it('fills in any other column from the previous year row', () => {
      expect(isFilledInColumn('DATE_OF_EXPORT', table)).toBe(true)
    })
  })

  describe('columnComparisonsOf', () => {
    const columnSchemas = new Map([
      ['DATE_OF_EXPORT', createDateFieldSchema()],
      ['OSR_ID', Joi.number()],
      ['GROSS_WEIGHT', Joi.number()],
      ['RECYCLABLE_PROPORTION_PERCENTAGE', Joi.number()]
    ])

    /**
     * @param {string} header
     * @param {unknown} enteredValue
     * @param {unknown} previousYearValue
     */
    const columnComparisonOf = (header, enteredValue, previousYearValue) =>
      columnComparisonsOf({
        headers: [header],
        enteredRow: [enteredValue],
        previousYearRow: { [header]: previousYearValue },
        columnSchemas,
        table
      }).get(header)

    it.for([
      {
        description: 'a column the linked row left blank as inherited',
        header: 'OSR_NAME',
        entered: null,
        previousYear: 'Overseas Ltd',
        comparison: INHERITED
      },
      {
        description: 'a column only the linked row fills as added',
        header: 'OSR_NAME',
        entered: 'Overseas Ltd',
        previousYear: null,
        comparison: ADDED
      },
      {
        description: 'a column the previous year row does not hold as added',
        header: 'OSR_NAME',
        entered: 'Overseas Ltd',
        previousYear: undefined,
        comparison: ADDED
      },
      {
        description: 'a column with the same value in both years as the same',
        header: 'OSR_NAME',
        entered: 'Overseas Ltd',
        previousYear: 'Overseas Ltd',
        comparison: SAME
      },
      {
        description: 'a dropdown left on Choose option as blank',
        header: 'WAS_THE_WASTE_REFUSED',
        entered: 'Choose option',
        previousYear: 'Yes',
        comparison: INHERITED
      },
      {
        description: 'a cell of only spaces as blank',
        header: 'OSR_NAME',
        entered: '   ',
        previousYear: 'Overseas Ltd',
        comparison: INHERITED
      },
      {
        description: 'a value with spaces around it as the same',
        header: 'OSR_NAME',
        entered: ' Overseas Ltd ',
        previousYear: 'Overseas Ltd',
        comparison: SAME
      },
      {
        description: 'a value in a different case as changed',
        header: 'OSR_NAME',
        entered: 'overseas ltd',
        previousYear: 'Overseas Ltd',
        comparison: CHANGED
      },
      {
        description: 'a number typed as text as its column schema reads it',
        header: 'OSR_ID',
        entered: '100',
        previousYear: 100,
        comparison: SAME
      },
      {
        description:
          'a column with no value rule as text, so a number cell matches a text cell',
        header: 'WEIGHBRIDGE_TICKET',
        entered: '12345',
        previousYear: 12345,
        comparison: SAME
      },
      {
        description: 'a value the template fills in on a linked row as blank',
        header: 'WERE_PRN_OR_PERN_ISSUED_ON_THIS_WASTE',
        entered: 'No',
        previousYear: 'Yes',
        comparison: INHERITED
      },
      {
        description:
          'a previous year value that matches what the template fills in as answered',
        header: 'WERE_PRN_OR_PERN_ISSUED_ON_THIS_WASTE',
        entered: 'Yes',
        previousYear: 'No',
        comparison: CHANGED
      },
      {
        description: 'a tonnage to two decimal places, as it is stored',
        header: 'GROSS_WEIGHT',
        entered: 10.004,
        previousYear: 10,
        comparison: SAME
      },
      {
        description: 'a tonnage rounded half up',
        header: 'GROSS_WEIGHT',
        entered: 10.005,
        previousYear: 10,
        comparison: CHANGED
      },
      {
        description:
          'a number in a column not stored rounded at full precision',
        header: 'RECYCLABLE_PROPORTION_PERCENTAGE',
        entered: 0.375,
        previousYear: 0.37,
        comparison: CHANGED
      },
      {
        description: 'a "No" answered later in a different case as the same',
        header: 'WAS_THE_WASTE_REFUSED',
        entered: 'no',
        previousYear: 'No',
        comparison: SAME
      },
      {
        description:
          'a "Yes" answered later with spaces and lower case as the same',
        header: 'WAS_THE_WASTE_REFUSED',
        entered: ' yes ',
        previousYear: 'Yes',
        comparison: SAME
      },
      {
        description: 'a "Yes" answered later as "No", in any case, as changed',
        header: 'WAS_THE_WASTE_REFUSED',
        entered: 'no',
        previousYear: 'YES',
        comparison: CHANGED
      },
      {
        description:
          'an answer later that is neither Yes nor No as typed, keeping its case',
        header: 'WAS_THE_WASTE_REFUSED',
        entered: 'maybe',
        previousYear: 'Maybe',
        comparison: CHANGED
      }
    ])(
      'compares $description',
      ({ header, entered, previousYear, comparison }) => {
        expect(
          columnComparisonOf(header, entered, previousYear)?.comparison
        ).toBe(comparison)
      }
    )

    it('compares a column with a different value as changed', () => {
      expect(
        columnComparisonOf('OSR_NAME', 'Overseas Ltd', 'Overseas 2026 Ltd')
      ).toStrictEqual({
        comparison: CHANGED,
        check: VALUE_DIFFERS,
        entered: 'Overseas Ltd',
        previousYear: 'Overseas 2026 Ltd'
      })
    })

    it('compares a date as its column schema reads it', () => {
      expect(
        columnComparisonOf(
          'DATE_OF_EXPORT',
          new Date('2026-11-01'),
          '2026-11-01'
        )
      ).toStrictEqual({
        comparison: SAME,
        check: NONE,
        entered: '2026-11-01',
        previousYear: '2026-11-01'
      })
    })

    it.for([
      {
        description: 'a column that repeats the previous year row',
        header: 'OSR_NAME',
        entered: 'Overseas Ltd',
        previousYear: 'Overseas Ltd',
        check: NONE
      },
      {
        description: 'a column the linked row left blank',
        header: 'OSR_NAME',
        entered: null,
        previousYear: 'Overseas Ltd',
        check: NONE
      },
      {
        description: 'a column only the linked row fills as a date',
        header: 'DATE_OF_EXPORT',
        entered: '2026-12-28',
        previousYear: null,
        check: EARLIER_YEAR_DATE
      },
      {
        description: 'a column given differently as a different value',
        header: 'DATE_OF_EXPORT',
        entered: '2026-12-28',
        previousYear: '2026-11-01',
        check: VALUE_DIFFERS
      },
      {
        description: 'a column that may differ, given differently, as a date',
        header: 'NET_WEIGHT',
        entered: 0,
        previousYear: 850,
        check: EARLIER_YEAR_DATE
      },
      {
        description: 'a previous year "no" answered later as "Yes" as a date',
        header: 'WAS_THE_WASTE_REFUSED',
        entered: 'Yes',
        previousYear: 'no',
        check: EARLIER_YEAR_DATE
      },
      {
        description:
          'a previous year "Yes" answered later as "No" as a different value',
        header: 'WAS_THE_WASTE_REFUSED',
        entered: 'No',
        previousYear: 'Yes',
        check: VALUE_DIFFERS
      },
      {
        description:
          'a column only the linked row fills that belongs on the previous year row as missing there',
        header: 'SUPPLIER_NAME',
        entered: 'Supplier Co',
        previousYear: null,
        check: MISSING_ON_PREVIOUS_YEAR_ROW
      },
      {
        description:
          'a column that belongs on the previous year row, given differently, as a different value',
        header: 'SUPPLIER_NAME',
        entered: 'Supplier Co',
        previousYear: 'Supplier 2026 Co',
        check: VALUE_DIFFERS
      }
    ])('checks $description', ({ header, entered, previousYear, check }) => {
      expect(columnComparisonOf(header, entered, previousYear)?.check).toBe(
        check
      )
    })

    it('leaves out the columns a linked row keeps as entered', () => {
      const columnComparisons = columnComparisonsOf({
        headers: [
          null,
          '__EPR_SKIP_COLUMN',
          'ROW_ID',
          'PREVIOUS_YEAR_ROW_ID',
          'OSR_NAME'
        ],
        enteredRow: ['x', 'x', 1001, 1500, 'Overseas Ltd'],
        previousYearRow: { ROW_ID: 1500, OSR_NAME: 'Overseas Ltd' },
        columnSchemas,
        table
      })

      expect([...columnComparisons.keys()]).toStrictEqual(['OSR_NAME'])
    })
  })
})
