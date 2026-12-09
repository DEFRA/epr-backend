import Boom from '@hapi/boom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { waitForVersion } from './wait-for-version.js'

/**
 * A repository whose findById answers each call with the next of `answers`,
 * then repeats the last. An Error answer is thrown.
 *
 * @param {Array<{ version: number } | null | Error>} answers
 */
const repositoryAnswering = (answers) => {
  let calls = 0
  return {
    findById: vi.fn(async () => {
      const answer = answers[Math.min(calls++, answers.length - 1)]
      if (answer instanceof Error) {
        throw answer
      }
      return answer
    })
  }
}

describe('waitForVersion', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('returns the resource once it reaches the version', async () => {
    const repository = repositoryAnswering([{ version: 1 }, { version: 2 }])

    const waiting = waitForVersion(repository, 'id-1', 2)
    await vi.runAllTimersAsync()

    await expect(waiting).resolves.toEqual({ version: 2 })
  })

  it('reads again while the repository answers null', async () => {
    const repository = repositoryAnswering([null, { version: 1 }])

    const waiting = waitForVersion(repository, 'id-1', 1)
    await vi.runAllTimersAsync()

    await expect(waiting).resolves.toEqual({ version: 1 })
  })

  it('asks the repository for the version it waits for', async () => {
    const repository = repositoryAnswering([{ version: 2 }])

    await waitForVersion(repository, 'id-1', 2)

    expect(repository.findById).toHaveBeenCalledWith('id-1', 2)
  })

  it('fails at once when the repository answers not found', async () => {
    const repository = repositoryAnswering([
      Boom.notFound('Organisation with id not-an-id not found')
    ])

    await expect(waitForVersion(repository, 'not-an-id', 1)).rejects.toThrow(
      'Organisation with id not-an-id not found'
    )
    expect(repository.findById).toHaveBeenCalledTimes(1)
  })

  it('throws any other error the repository throws', async () => {
    const repository = repositoryAnswering([Boom.badImplementation('broken')])

    await expect(waitForVersion(repository, 'id-1', 1)).rejects.toThrow(
      'broken'
    )
  })

  it('throws a consistency timeout when the resource never appears', async () => {
    const repository = repositoryAnswering([null])

    const thrown = waitForVersion(repository, 'id-1', 1).catch((error) => error)
    await vi.runAllTimersAsync()

    expect(await thrown).toMatchObject({
      isBoom: true,
      output: { statusCode: 500 },
      message: 'Consistency timeout waiting for minimum version'
    })
  })
})

describe('waitForVersion on the real clock', () => {
  it('gives up within the configured budget, well inside the test timeout', async () => {
    const repository = repositoryAnswering([null])

    await expect(waitForVersion(repository, 'id-1', 1)).rejects.toMatchObject({
      isBoom: true,
      output: { statusCode: 500 },
      message: 'Consistency timeout waiting for minimum version'
    })
  })
})
