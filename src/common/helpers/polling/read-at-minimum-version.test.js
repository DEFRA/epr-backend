import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  DEFAULT_CONSISTENCY_BUDGET_MS,
  readAtMinimumVersion
} from './read-at-minimum-version.js'

/**
 * A read that answers each call with the next of `answers`, then repeats the
 * last, recording when each call was made.
 *
 * @param {Array<{ version: number } | null>} answers
 */
const readAnswering = (answers) => {
  const calledAt = []
  const read = vi.fn(async () => {
    calledAt.push(Date.now())
    return answers[Math.min(calledAt.length - 1, answers.length - 1)]
  })
  return { read, calledAt }
}

describe('readAtMinimumVersion', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('reads once and returns what it finds when no minimum version is asked for', async () => {
    const { read } = readAnswering([{ version: 1 }])

    const found = await readAtMinimumVersion(read, undefined)

    expect(found).toEqual({ version: 1 })
    expect(read).toHaveBeenCalledTimes(1)
  })

  it('reads once and returns null when no minimum version is asked for and nothing is found', async () => {
    const { read } = readAnswering([null])

    const found = await readAtMinimumVersion(read, undefined)

    expect(found).toBeNull()
    expect(read).toHaveBeenCalledTimes(1)
  })

  it('returns the first read when it is already at the minimum version', async () => {
    const { read } = readAnswering([{ version: 3 }])

    const found = await readAtMinimumVersion(read, 2)

    expect(found).toEqual({ version: 3 })
    expect(read).toHaveBeenCalledTimes(1)
  })

  it('reads again until the minimum version arrives', async () => {
    const { read } = readAnswering([null, { version: 1 }, { version: 2 }])

    const reading = readAtMinimumVersion(read, 2)
    await vi.runAllTimersAsync()

    await expect(reading).resolves.toEqual({ version: 2 })
    expect(read).toHaveBeenCalledTimes(3)
  })

  it('waits longer before each read than before the last', async () => {
    const { read, calledAt } = readAnswering([{ version: 1 }])

    const reading = readAtMinimumVersion(read, 2).catch(() => {})
    await vi.runAllTimersAsync()
    await reading

    const waits = calledAt.slice(1).map((at, i) => at - calledAt[i])
    const fullWaits = waits.slice(0, -1)
    expect(fullWaits.length).toBeGreaterThan(3)
    fullWaits
      .slice(1)
      .forEach((wait, i) => expect(wait).toBeGreaterThanOrEqual(fullWaits[i]))
    expect(fullWaits.at(-1)).toBeGreaterThan(fullWaits[0])
  })

  it('gives up about 5 seconds after the first read by default', async () => {
    const { read, calledAt } = readAnswering([{ version: 1 }])

    const reading = readAtMinimumVersion(read, 2).catch(() => {})
    await vi.runAllTimersAsync()
    await reading

    expect(DEFAULT_CONSISTENCY_BUDGET_MS).toBe(5000)
    expect(calledAt.at(-1) - calledAt[0]).toBe(DEFAULT_CONSISTENCY_BUDGET_MS)
  })

  it('gives up after the budget it is given', async () => {
    const { read, calledAt } = readAnswering([{ version: 1 }])

    const reading = readAtMinimumVersion(read, 2, { budgetMs: 300 }).catch(
      () => {}
    )
    await vi.runAllTimersAsync()
    await reading

    expect(calledAt.at(-1) - calledAt[0]).toBe(300)
  })

  it('waits 25 milliseconds before the second read by default', async () => {
    const { read, calledAt } = readAnswering([null, { version: 1 }])

    const reading = readAtMinimumVersion(read, 1)
    await vi.runAllTimersAsync()
    await reading

    expect(calledAt[1] - calledAt[0]).toBe(25)
  })

  it('waits the first wait it is given before the second read', async () => {
    const { read, calledAt } = readAnswering([null, { version: 1 }])

    const reading = readAtMinimumVersion(read, 1, { firstWaitMs: 1 })
    await vi.runAllTimersAsync()
    await reading

    expect(calledAt[1] - calledAt[0]).toBe(1)
  })

  it('throws a consistency timeout when the record stays below the minimum version', async () => {
    const { read } = readAnswering([{ version: 1 }])

    const thrown = readAtMinimumVersion(read, 2).catch((error) => error)
    await vi.runAllTimersAsync()

    expect(await thrown).toMatchObject({
      isBoom: true,
      output: { statusCode: 500 },
      message: 'Consistency timeout waiting for minimum version',
      code: 'consistency_timeout',
      event: {
        action: 'read_at_minimum_version',
        reason: 'minimum_version=2 last_seen_version=1'
      }
    })
  })

  it('throws a consistency timeout when the record never appears within the budget', async () => {
    const { read } = readAnswering([null])

    const thrown = readAtMinimumVersion(read, 1).catch((error) => error)
    await vi.runAllTimersAsync()

    expect(await thrown).toMatchObject({
      isBoom: true,
      output: { statusCode: 500 },
      message: 'Consistency timeout waiting for minimum version',
      code: 'consistency_timeout',
      event: {
        action: 'read_at_minimum_version',
        reason: 'minimum_version=1 last_seen_version=none'
      }
    })
    expect(read.mock.calls.length).toBeGreaterThan(1)
  })

  it('returns null for a missing record when no minimum version is given', async () => {
    const { read } = readAnswering([null])

    await expect(readAtMinimumVersion(read, undefined)).resolves.toBeNull()
  })
})

describe('readAtMinimumVersion while a test holds the date still', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('still gives up after the budget', async () => {
    const { read } = readAnswering([{ version: 1 }])

    await expect(
      readAtMinimumVersion(read, 2, { budgetMs: 30, firstWaitMs: 1 })
    ).rejects.toMatchObject({
      isBoom: true,
      output: { statusCode: 500 },
      message: 'Consistency timeout waiting for minimum version'
    })
  })
})
