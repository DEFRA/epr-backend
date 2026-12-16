import { extractCellValue, isCellEmpty } from './cell-extractor.js'

describe('extractCellValue', () => {
  it('returns primitive values unchanged', () => {
    expect(extractCellValue('hello')).toBe('hello')
    expect(extractCellValue(123)).toBe(123)
    expect(extractCellValue(null)).toBe(null)
    expect(extractCellValue(undefined)).toBe(undefined)
  })

  it('extracts result from formula cell', () => {
    expect(extractCellValue({ formula: '=A1+B1', result: 42 })).toBe(42)
  })

  it('extracts result from sharedFormula cell', () => {
    expect(extractCellValue({ sharedFormula: 'B8', result: 1001 })).toBe(1001)
  })

  it('returns null for formula without result', () => {
    expect(extractCellValue({ formula: '=SUM(1,2,3)' })).toBe(null)
  })

  it('returns null for sharedFormula without result', () => {
    expect(extractCellValue({ sharedFormula: 'B8' })).toBe(null)
  })

  it('extracts text from richText cell', () => {
    expect(
      extractCellValue({
        richText: [{ text: 'Hello' }, { text: ' World' }]
      })
    ).toBe('Hello World')
  })

  it('throws error for unknown object cell type', () => {
    const unknownObject = { someProperty: 'value' }
    expect(() => extractCellValue(unknownObject)).toThrow(
      'Unknown cell value type'
    )
  })

  it('extracts text from hyperlink cell', () => {
    expect(
      extractCellValue({
        text: 'webuy@boomerang.co.uk',
        hyperlink: 'mailto:webuy@boomerang.co.uk'
      })
    ).toBe('webuy@boomerang.co.uk')
  })

  it('extracts text from hyperlink cell with URL', () => {
    expect(
      extractCellValue({
        text: 'Click here',
        hyperlink: 'https://example.com'
      })
    ).toBe('Click here')
  })

  it('converts Date objects to date-only strings', () => {
    const date = new Date('2025-08-01T00:00:00.000Z')
    expect(extractCellValue(date)).toBe('2025-08-01')
  })

  it('strips time component from Date objects', () => {
    const date = new Date('2025-12-25T14:30:00.000Z')
    expect(extractCellValue(date)).toBe('2025-12-25')
  })

  describe('invalid Date objects', () => {
    it('returns null for Date created from NaN', () => {
      expect(extractCellValue(new Date(NaN))).toBe(null)
    })

    it('returns null for Date created from invalid string', () => {
      expect(extractCellValue(new Date('invalid'))).toBe(null)
    })

    it('returns null for Date created from Infinity', () => {
      expect(extractCellValue(new Date(Infinity))).toBe(null)
    })

    it('returns null for formula with invalid date result', () => {
      expect(
        extractCellValue({
          formula: '=TODAY()',
          result: new Date(NaN)
        })
      ).toBe(null)
    })
  })

  describe('boolean values', () => {
    it('returns true unchanged', () => {
      expect(extractCellValue(true)).toBe(true)
    })

    it('returns false unchanged', () => {
      expect(extractCellValue(false)).toBe(false)
    })
  })

  describe('error values', () => {
    it.each([
      '#N/A',
      '#VALUE!',
      '#REF!',
      '#DIV/0!',
      '#NULL!',
      '#NAME?',
      '#NUM!'
    ])('returns null for %s error', (errorCode) => {
      expect(extractCellValue({ error: errorCode })).toBe(null)
    })
  })

  describe('hyperlink variations', () => {
    it('extracts text from hyperlink with tooltip', () => {
      expect(
        extractCellValue({
          text: 'Visit our site',
          hyperlink: 'https://example.com',
          tooltip: 'Click to visit example.com'
        })
      ).toBe('Visit our site')
    })

    it('extracts text from internal worksheet hyperlink', () => {
      expect(
        extractCellValue({
          text: 'Go to Sheet2',
          hyperlink: "#'Sheet2'!A1"
        })
      ).toBe('Go to Sheet2')
    })

    it('extracts text from mailto hyperlink', () => {
      expect(
        extractCellValue({
          text: 'contact@example.com',
          hyperlink: 'mailto:contact@example.com'
        })
      ).toBe('contact@example.com')
    })
  })

  describe('array formulas', () => {
    it('extracts result from array formula', () => {
      expect(
        extractCellValue({
          formula: 'A1',
          result: 10,
          shareType: 'array',
          ref: 'A2:B3'
        })
      ).toBe(10)
    })

    it('returns null for array formula without result', () => {
      expect(
        extractCellValue({
          formula: 'SUM(A1:A10)',
          shareType: 'array',
          ref: 'B1:B10'
        })
      ).toBe(null)
    })
  })

  describe('richText edge cases', () => {
    it('returns empty string for empty richText array', () => {
      expect(extractCellValue({ richText: [] })).toBe('')
    })

    it('handles richText with empty text segments', () => {
      expect(
        extractCellValue({
          richText: [{ text: '' }, { text: 'visible' }, { text: '' }]
        })
      ).toBe('visible')
    })

    it('handles richText with various font properties', () => {
      expect(
        extractCellValue({
          richText: [
            {
              font: {
                bold: true,
                size: 12,
                color: { argb: 'FFFF6600' },
                name: 'Calibri'
              },
              text: 'Bold'
            },
            {
              font: { italic: true, underline: true },
              text: ' and italic'
            }
          ]
        })
      ).toBe('Bold and italic')
    })
  })

  describe('formula with date result', () => {
    it('extracts date result from formula and converts to date-only string', () => {
      const dateResult = new Date('2025-06-15T00:00:00.000Z')
      expect(
        extractCellValue({
          formula: '=TODAY()',
          result: dateResult
        })
      ).toBe('2025-06-15')
    })
  })
})

describe('isCellEmpty', () => {
  it.each([
    ['null', null],
    ['undefined', undefined],
    ['an empty string', ''],
    ['a formula with no result', { formula: '=A1' }],
    ['an error cell', { error: '#N/A' }]
  ])('treats %s as empty', (_description, cellValue) => {
    expect(isCellEmpty(cellValue)).toBe(true)
  })

  it.each([
    ['text', 'hello'],
    ['zero', 0],
    ['false', false]
  ])('treats %s as not empty', (_description, cellValue) => {
    expect(isCellEmpty(cellValue)).toBe(false)
  })
})
