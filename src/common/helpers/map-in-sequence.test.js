import { describe, expect, it } from 'vitest'

import { mapInSequence } from './map-in-sequence.js'

describe('mapInSequence', () => {
  it('returns each item mapped, in order', async () => {
    const result = await mapInSequence([1, 2, 3], async (n) => n * 10)

    expect(result).toEqual([10, 20, 30])
  })

  it('returns an empty array for no items', async () => {
    const result = await mapInSequence([], async () => 'unused')

    expect(result).toEqual([])
  })

  it('starts each item only once the one before it has finished', async () => {
    /** @type {{ name: string, finishedBefore: string[] }[]} */
    const started = []
    /** @type {string[]} */
    const finished = []

    await mapInSequence(['first', 'second'], async (name) => {
      started.push({ name, finishedBefore: [...finished] })
      await new Promise((resolve) => setTimeout(resolve, 5))
      finished.push(name)
    })

    expect(started).toEqual([
      { name: 'first', finishedBefore: [] },
      { name: 'second', finishedBefore: ['first'] }
    ])
  })
})
