import { describe, it, expect } from 'vitest'
import { countIgnored, comment } from './openapi-ignore-count.mjs'

const IGNORE_FILE = `# header
src/openapi/api-spec.json:
  no-empty-servers:
    - '#/openapi'
  operation-summary:
    - '#/paths/~1health/get/summary'
    - '#/paths/~1organisations/get/summary'
`

describe('countIgnored', () => {
  it('counts-ignored-locations-per-rule', () => {
    expect(countIgnored(IGNORE_FILE)).toStrictEqual({
      'no-empty-servers': 1,
      'operation-summary': 2
    })
  })

  it('counts-nothing-when-the-file-is-empty', () => {
    expect(countIgnored('')).toStrictEqual({})
  })
})

describe('comment', () => {
  const head = { 'operation-summary': 1 }
  const base = { 'no-empty-servers': 1, 'operation-summary': 2 }
  const text = comment(head, base, 'main')

  it('lists-every-rule-from-either-side-with-its-change', () => {
    expect(text).toContain('| `no-empty-servers` | 0 | 1 | down 1 |')
    expect(text).toContain('| `operation-summary` | 1 | 2 | down 1 |')
  })

  it('totals-the-ignored-problems', () => {
    expect(text).toContain('| **Total** | 1 | 3 | down 2 |')
  })

  it('reports-no-change-when-counts-match', () => {
    expect(comment(base, base, 'main')).toContain(
      '| **Total** | 3 | 3 | no change |'
    )
  })
})
