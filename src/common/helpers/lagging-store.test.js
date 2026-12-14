import { setImmediate as nextTick, setTimeout } from 'node:timers/promises'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  createReplication,
  readSecondaryAtMinimumVersion
} from './lagging-store.js'

describe('createStore', () => {
  it('serves what it was created with on the secondary at once', () => {
    const store = createReplication().createStore(
      new Map([['a', { version: 1 }]])
    )

    expect(store.secondary().get('a')).toEqual({ version: 1 })
  })

  it('serves an insert on the secondary only once caught up', () => {
    const store = createReplication().createStore(new Map())

    store.write((primary) => primary.set('a', { version: 1 }))

    expect(store.primary.get('a')).toEqual({ version: 1 })
    expect(store.secondary().has('a')).toBe(false)
    store.catchUp()
    expect(store.secondary().get('a')).toEqual({ version: 1 })
  })

  it('serves an update on the secondary only once caught up', () => {
    const store = createReplication().createStore([{ id: 'a', version: 1 }])

    store.write((primary) => {
      primary[0].version = 2
    })

    expect(store.secondary()).toEqual([{ id: 'a', version: 1 }])
    store.catchUp()
    expect(store.secondary()).toEqual([{ id: 'a', version: 2 }])
  })

  it('serves a delete on the secondary only once caught up', () => {
    const store = createReplication().createStore(
      new Map([['a', { version: 1 }]])
    )

    store.write((primary) => primary.delete('a'))

    expect(store.secondary().has('a')).toBe(true)
    store.catchUp()
    expect(store.secondary().has('a')).toBe(false)
  })

  it('catches up with every write made before it catches up', () => {
    const store = createReplication().createStore(new Map())

    store.write((primary) => primary.set('a', { version: 1 }))
    store.write((primary) => primary.set('b', { version: 1 }))
    store.catchUp()

    expect([...store.secondary().keys()]).toEqual(['a', 'b'])
  })

  it('does not catch up by itself, however long the reader waits', async () => {
    const store = createReplication().createStore(new Map())

    store.write((primary) => primary.set('a', { version: 1 }))
    await nextTick()
    await setTimeout(1)

    expect(store.secondary().has('a')).toBe(false)
  })

  it('catches up only its own writes', () => {
    const caughtUp = createReplication().createStore(new Map())
    const lagging = createReplication().createStore(new Map())

    caughtUp.write((primary) => primary.set('a', { version: 1 }))
    lagging.write((primary) => primary.set('a', { version: 1 }))
    caughtUp.catchUp()

    expect(caughtUp.secondary().has('a')).toBe(true)
    expect(lagging.secondary().has('a')).toBe(false)
  })

  it('returns what the write returns', () => {
    const store = createReplication().createStore(new Map())

    expect(store.write(() => 'written')).toBe('written')
  })

  it('keeps the secondary apart from the primary', () => {
    const record = { version: 1 }
    const store = createReplication().createStore(new Map([['a', record]]))

    record.version = 2
    store.write(() => {})
    store.catchUp()
    record.version = 3

    expect(store.secondary().get('a')).toEqual({ version: 2 })
  })
})

describe('settled', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('catches up every store in the replication with a write made before it', async () => {
    const replication = createReplication()
    const first = replication.createStore(new Map())
    const second = replication.createStore([{ id: 'a' }])

    first.write((primary) => primary.set('a', { version: 1 }))
    second.write((primary) => primary.push({ id: 'b' }))
    await replication.settled()

    expect(first.secondary().get('a')).toEqual({ version: 1 })
    expect(second.secondary()).toEqual([{ id: 'a' }, { id: 'b' }])
  })

  it('leaves a store in another replication behind', async () => {
    const replication = createReplication()
    const other = createReplication().createStore(new Map())

    other.write((primary) => primary.set('a', { version: 1 }))
    await replication.settled()

    expect(other.secondary().has('a')).toBe(false)
  })

  it('leaves a later write behind', async () => {
    const replication = createReplication()
    const store = replication.createStore(new Map())

    store.write((primary) => primary.set('a', { version: 1 }))
    await replication.settled()
    store.write((primary) => primary.set('a', { version: 2 }))

    expect(store.secondary().get('a')).toEqual({ version: 1 })
  })

  it('catches up while a test fakes timers', async () => {
    vi.useFakeTimers()
    const replication = createReplication()
    const store = replication.createStore(new Map())

    store.write((primary) => primary.set('a', { version: 1 }))
    await replication.settled()

    expect(store.secondary().get('a')).toEqual({ version: 1 })
  })
})

describe('timePassesBetweenRequests', () => {
  it('lets a later request read what an earlier one wrote', async () => {
    const replication = createReplication()
    const store = replication.createStore(new Map())

    store.write((primary) => primary.set('a', { version: 1 }))
    await replication.timePassesBetweenRequests()

    expect(store.secondary().get('a')).toEqual({ version: 1 })
  })
})

describe('readSecondaryAtMinimumVersion', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  /** @param {import('./lagging-store.js').LaggingStore<Map<string, { version: number }>>} store */
  const readA = (store) => () => store.secondary().get('a') ?? null

  it('reads once and lags, given no minimum version', async () => {
    const store = createReplication().createStore(new Map())
    store.write((primary) => primary.set('a', { version: 1 }))

    await expect(
      readSecondaryAtMinimumVersion(store, readA(store))
    ).resolves.toBeNull()
  })

  it('catches up to read a version the secondary lacks', async () => {
    const store = createReplication().createStore(new Map())
    store.write((primary) => primary.set('a', { version: 1 }))

    await expect(
      readSecondaryAtMinimumVersion(store, readA(store), 1)
    ).resolves.toEqual({ version: 1 })
  })

  it('leaves later writes behind when the secondary already holds the version', async () => {
    const store = createReplication().createStore(new Map())
    store.write((primary) => primary.set('a', { version: 1 }))
    store.catchUp()
    store.write((primary) => primary.set('b', { version: 1 }))

    await expect(
      readSecondaryAtMinimumVersion(store, readA(store), 1)
    ).resolves.toEqual({ version: 1 })
    expect(store.secondary().has('b')).toBe(false)
  })

  it('fails at once when no write made the version, while a test fakes timers', async () => {
    vi.useFakeTimers()
    const store = createReplication().createStore(new Map())
    store.write((primary) => primary.set('a', { version: 1 }))

    await expect(
      readSecondaryAtMinimumVersion(store, readA(store), 2)
    ).rejects.toThrow('Consistency timeout waiting for minimum version')
  })
})
