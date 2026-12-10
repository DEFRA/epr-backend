import { setImmediate as nextTick } from 'node:timers/promises'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  createLaggingStore,
  settled,
  timePassesBetweenRequests
} from './lagging-store.js'

describe('createLaggingStore', () => {
  it('serves what it was created with on the secondary at once', () => {
    const store = createLaggingStore(new Map([['a', { version: 1 }]]))

    expect(store.secondary().get('a')).toEqual({ version: 1 })
  })

  it('serves an insert on the secondary only after the next tick', async () => {
    const store = createLaggingStore(new Map())

    store.write((primary) => primary.set('a', { version: 1 }))

    expect(store.primary.get('a')).toEqual({ version: 1 })
    expect(store.secondary().has('a')).toBe(false)
    await nextTick()
    expect(store.secondary().get('a')).toEqual({ version: 1 })
  })

  it('serves an update on the secondary only after the next tick', async () => {
    const store = createLaggingStore([{ id: 'a', version: 1 }])

    store.write((primary) => {
      primary[0].version = 2
    })

    expect(store.secondary()).toEqual([{ id: 'a', version: 1 }])
    await nextTick()
    expect(store.secondary()).toEqual([{ id: 'a', version: 2 }])
  })

  it('serves a delete on the secondary only after the next tick', async () => {
    const store = createLaggingStore(new Map([['a', { version: 1 }]]))

    store.write((primary) => primary.delete('a'))

    expect(store.secondary().has('a')).toBe(true)
    await nextTick()
    expect(store.secondary().has('a')).toBe(false)
  })

  it('catches up with every write made before the next tick', async () => {
    const store = createLaggingStore(new Map())

    store.write((primary) => primary.set('a', { version: 1 }))
    store.write((primary) => primary.set('b', { version: 1 }))
    await nextTick()

    expect([...store.secondary().keys()]).toEqual(['a', 'b'])
  })

  it('returns what the write returns', () => {
    const store = createLaggingStore(new Map())

    expect(store.write(() => 'written')).toBe('written')
  })

  it('keeps the secondary apart from the primary', async () => {
    const record = { version: 1 }
    const store = createLaggingStore(new Map([['a', record]]))

    record.version = 2
    store.write(() => {})
    await nextTick()
    record.version = 3

    expect(store.secondary().get('a')).toEqual({ version: 2 })
  })

  describe('while a test fakes timers', () => {
    afterEach(() => {
      vi.useRealTimers()
    })

    it('catches up once settled', async () => {
      vi.useFakeTimers()
      const store = createLaggingStore(new Map())

      store.write((primary) => primary.set('a', { version: 1 }))
      await settled()

      expect(store.secondary().get('a')).toEqual({ version: 1 })
    })
  })
})

describe('timePassesBetweenRequests', () => {
  it('lets a later request read what an earlier one wrote', async () => {
    const store = createLaggingStore(new Map())

    store.write((primary) => primary.set('a', { version: 1 }))
    await timePassesBetweenRequests()

    expect(store.secondary().get('a')).toEqual({ version: 1 })
  })
})
