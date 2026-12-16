import { describe, beforeEach, expect } from 'vitest'

import {
  toAccreditationNumber,
  toRegistrationNumber
} from '#domain/organisations/numbers.js'
import { ROW_OUTCOME } from '#summary-logs/domain/table-schemas/validation-pipeline.js'
import { WASTE_RECORD_TYPE } from '#waste-records/domain/model.js'

import { SummaryLogRowStateConflictError } from '../port.js'

import {
  buildRowStateLink,
  buildSummaryLogRowStateEntry,
  CONCURRENT_WRITERS,
  DEFAULT_LEDGER_ID,
  storedRowStates
} from '../test-data.js'

/** @import { LaggingStores } from '#common/helpers/lagging-store.js' */

const LINK = buildRowStateLink()

const excludedClassification = {
  outcome: ROW_OUTCOME.EXCLUDED,
  reasons: [{ code: 'PRN_ISSUED' }],
  transactionAmount: 0
}

export const testUpsertSummaryLogRowStatesBehaviour = (it) => {
  describe('upsertSummaryLogRowStates', () => {
    let repository
    /** @type {Pick<LaggingStores, 'settled'>} */
    let laggingStores

    beforeEach(
      (
        /** @type {*} */ {
          summaryLogRowStatesRepository,
          laggingStores: stores
        }
      ) => {
        repository = summaryLogRowStatesRepository()
        laggingStores = stores
      }
    )

    /**
     * The distinct state documents the default ledger's submissions hold, in
     * the order they were stored.
     *
     * @param {...string} summaryLogIds
     */
    const storedStates = async (...summaryLogIds) => {
      const byId = new Map()
      for (const summaryLogId of summaryLogIds) {
        const states = await storedRowStates(
          repository,
          laggingStores,
          DEFAULT_LEDGER_ID,
          summaryLogId
        )
        for (const state of states) {
          byId.set(state.id, state)
        }
      }
      return [...byId.values()]
    }

    it('inserts a new state document for a previously unseen row', async () => {
      await repository.upsertSummaryLogRowStates(
        DEFAULT_LEDGER_ID,
        [buildSummaryLogRowStateEntry()],
        'log-1'
      )

      const [state] = await storedStates('log-1')
      expect(state.id).toEqual(expect.any(String))
      expect(state.id).not.toBe('')
      const { organisationNumber, registrationNumber, accreditationNumber } =
        DEFAULT_LEDGER_ID
      expect(state.organisationNumber).toBe(organisationNumber)
      expect(state.registrationNumber).toBe(registrationNumber)
      expect(state.accreditationNumber).toBe(accreditationNumber)
      expect(state.rowId).toBe('row-1')
      expect(state.processingType).toBe('REPROCESSOR_INPUT')
      expect(state.data).not.toHaveProperty('processingType')
      expect(state.summaryLogIds).toEqual(['log-1'])
    })

    it('stores nothing when the submission has no rows', async () => {
      await repository.upsertSummaryLogRowStates(DEFAULT_LEDGER_ID, [], 'log-1')

      expect(await storedStates('log-1')).toEqual([])
    })

    it('stores a state for each row of the submission', async () => {
      await repository.upsertSummaryLogRowStates(
        DEFAULT_LEDGER_ID,
        [
          buildSummaryLogRowStateEntry({ rowId: 'row-a' }),
          buildSummaryLogRowStateEntry({ rowId: 'row-b' }),
          buildSummaryLogRowStateEntry({ rowId: 'row-c' })
        ],
        'log-1'
      )

      const states = await storedStates('log-1')
      expect(states.map((s) => s.rowId).sort()).toEqual([
        'row-a',
        'row-b',
        'row-c'
      ])
    })

    it('stores a registered-only state with a null accreditation number', async () => {
      const registeredOnly = { ...DEFAULT_LEDGER_ID, accreditationNumber: null }
      await repository.upsertSummaryLogRowStates(
        registeredOnly,
        [buildSummaryLogRowStateEntry()],
        'log-1'
      )

      const [state] = await storedRowStates(
        repository,
        laggingStores,
        registeredOnly,
        'log-1'
      )
      expect(state.accreditationNumber).toBeNull()
    })

    describe('content-match dedup', () => {
      it('reuses the existing document when an unchanged row recommits, growing membership', async () => {
        const entry = buildSummaryLogRowStateEntry()

        await repository.upsertSummaryLogRowStates(
          DEFAULT_LEDGER_ID,
          [entry],
          'log-1'
        )
        const [first] = await storedStates('log-1')
        await repository.upsertSummaryLogRowStates(
          DEFAULT_LEDGER_ID,
          [entry],
          'log-2'
        )
        const [second] = await storedStates('log-2')

        expect(second.id).toBe(first.id)
        expect(second.summaryLogIds).toEqual(['log-1', 'log-2'])
        expect(await storedStates('log-1', 'log-2')).toHaveLength(1)
      })

      it('inserts a new document when only the row data changes', async () => {
        await repository.upsertSummaryLogRowStates(
          DEFAULT_LEDGER_ID,
          [buildSummaryLogRowStateEntry({ data: { tonnage: 10 } })],
          'log-1'
        )
        await repository.upsertSummaryLogRowStates(
          DEFAULT_LEDGER_ID,
          [buildSummaryLogRowStateEntry({ data: { tonnage: 20 } })],
          'log-2'
        )

        const history = await storedStates('log-1', 'log-2')
        expect(history).toHaveLength(2)
        expect(history.map((s) => s.summaryLogIds)).toEqual([
          ['log-1'],
          ['log-2']
        ])
      })

      it('inserts a new document when only the processingType changes', async () => {
        await repository.upsertSummaryLogRowStates(
          DEFAULT_LEDGER_ID,
          [
            buildSummaryLogRowStateEntry({
              processingType: 'REPROCESSOR_INPUT'
            })
          ],
          'log-1'
        )
        await repository.upsertSummaryLogRowStates(
          DEFAULT_LEDGER_ID,
          [
            buildSummaryLogRowStateEntry({
              processingType: 'REPROCESSOR_OUTPUT'
            })
          ],
          'log-2'
        )

        expect(await storedStates('log-1', 'log-2')).toHaveLength(2)
      })

      it('inserts a new document when only the classification changes', async () => {
        await repository.upsertSummaryLogRowStates(
          DEFAULT_LEDGER_ID,
          [buildSummaryLogRowStateEntry()],
          'log-1'
        )
        await repository.upsertSummaryLogRowStates(
          DEFAULT_LEDGER_ID,
          [
            buildSummaryLogRowStateEntry({
              classification: excludedClassification
            })
          ],
          'log-2'
        )

        expect(await storedStates('log-1', 'log-2')).toHaveLength(2)
      })

      it('inserts a new document when only the link changes', async () => {
        await repository.upsertSummaryLogRowStates(
          DEFAULT_LEDGER_ID,
          [buildSummaryLogRowStateEntry({ link: LINK })],
          'log-1'
        )
        await repository.upsertSummaryLogRowStates(
          DEFAULT_LEDGER_ID,
          [
            buildSummaryLogRowStateEntry({
              link: buildRowStateLink({ rowStateId: 'state-1500-b' })
            })
          ],
          'log-2'
        )

        expect(await storedStates('log-1', 'log-2')).toHaveLength(2)
      })

      it('inserts a new document when a row gains a link', async () => {
        await repository.upsertSummaryLogRowStates(
          DEFAULT_LEDGER_ID,
          [buildSummaryLogRowStateEntry()],
          'log-1'
        )
        await repository.upsertSummaryLogRowStates(
          DEFAULT_LEDGER_ID,
          [buildSummaryLogRowStateEntry({ link: LINK })],
          'log-2'
        )

        expect(await storedStates('log-1', 'log-2')).toHaveLength(2)
      })

      it('reuses the existing document when a linked row recommits unchanged', async () => {
        const entry = buildSummaryLogRowStateEntry({ link: LINK })

        await repository.upsertSummaryLogRowStates(
          DEFAULT_LEDGER_ID,
          [entry],
          'log-1'
        )
        const [first] = await storedStates('log-1')
        await repository.upsertSummaryLogRowStates(
          DEFAULT_LEDGER_ID,
          [entry],
          'log-2'
        )
        const [second] = await storedStates('log-2')

        expect(second.id).toBe(first.id)
        expect(second.link).toEqual(LINK)
      })

      it('reuses the original document when a row reverts A→B→A', async () => {
        const stateA = buildSummaryLogRowStateEntry({ data: { tonnage: 10 } })
        const stateB = buildSummaryLogRowStateEntry({ data: { tonnage: 20 } })

        await repository.upsertSummaryLogRowStates(
          DEFAULT_LEDGER_ID,
          [stateA],
          'log-1'
        )
        const [a1] = await storedStates('log-1')
        await repository.upsertSummaryLogRowStates(
          DEFAULT_LEDGER_ID,
          [stateB],
          'log-2'
        )
        await repository.upsertSummaryLogRowStates(
          DEFAULT_LEDGER_ID,
          [stateA],
          'log-3'
        )
        const [a3] = await storedStates('log-3')

        expect(a3.id).toBe(a1.id)
        expect(a3.summaryLogIds).toEqual(['log-1', 'log-3'])

        const history = await storedStates('log-1', 'log-2', 'log-3')
        expect(history).toHaveLength(2)
      })

      it('keeps ledgers isolated when deduping identical content', async () => {
        const entry = buildSummaryLogRowStateEntry()

        await repository.upsertSummaryLogRowStates(
          DEFAULT_LEDGER_ID,
          [entry],
          'log-1'
        )
        const otherLedgerId = {
          ...DEFAULT_LEDGER_ID,
          registrationNumber: toRegistrationNumber('REG-2'),
          accreditationNumber: toAccreditationNumber('ACC-1')
        }
        await repository.upsertSummaryLogRowStates(
          otherLedgerId,
          [entry],
          'log-2'
        )
        await laggingStores.settled()

        expect(
          await repository.findWasteRecordStatesForSummaryLog(
            DEFAULT_LEDGER_ID,
            'log-1'
          )
        ).toHaveLength(1)
        expect(
          await repository.findWasteRecordStatesForSummaryLog(
            otherLedgerId,
            'log-2'
          )
        ).toHaveLength(1)
      })

      it('keeps waste-record types of the same rowId isolated when deduping', async () => {
        const entry = buildSummaryLogRowStateEntry()

        await repository.upsertSummaryLogRowStates(
          DEFAULT_LEDGER_ID,
          [entry],
          'log-1'
        )
        await repository.upsertSummaryLogRowStates(
          DEFAULT_LEDGER_ID,
          [
            buildSummaryLogRowStateEntry({
              wasteRecordType: WASTE_RECORD_TYPE.PROCESSED
            })
          ],
          'log-1'
        )
        await laggingStores.settled()

        expect(
          await repository.findWasteRecordStatesForSummaryLog(
            DEFAULT_LEDGER_ID,
            'log-1'
          )
        ).toHaveLength(2)
      })
    })

    describe('idempotent-upsert', () => {
      it('adds no document and no duplicate membership when a submission is replayed', async () => {
        const entry = buildSummaryLogRowStateEntry()

        await repository.upsertSummaryLogRowStates(
          DEFAULT_LEDGER_ID,
          [entry],
          'log-1'
        )
        await repository.upsertSummaryLogRowStates(
          DEFAULT_LEDGER_ID,
          [entry],
          'log-1'
        )

        const states = await storedStates('log-1')
        expect(states).toHaveLength(1)
        expect(states[0].summaryLogIds).toEqual(['log-1'])
      })
    })

    describe('one-state-per-row-per-summary-log', () => {
      it('refuses a second state for a row the summary log already holds', async () => {
        await repository.upsertSummaryLogRowStates(
          DEFAULT_LEDGER_ID,
          [buildSummaryLogRowStateEntry()],
          'log-1'
        )
        const held = await storedStates('log-1')

        await expect(
          repository.upsertSummaryLogRowStates(
            DEFAULT_LEDGER_ID,
            [
              buildSummaryLogRowStateEntry({
                classification: excludedClassification
              })
            ],
            'log-1'
          )
        ).rejects.toBeInstanceOf(SummaryLogRowStateConflictError)

        expect(await storedStates('log-1')).toEqual(held)
      })

      it('refuses two states for one row in the same write', async () => {
        await expect(
          repository.upsertSummaryLogRowStates(
            DEFAULT_LEDGER_ID,
            [
              buildSummaryLogRowStateEntry(),
              buildSummaryLogRowStateEntry({
                classification: excludedClassification
              })
            ],
            'log-1'
          )
        ).rejects.toBeInstanceOf(SummaryLogRowStateConflictError)

        expect(await storedStates('log-1')).toEqual([])
      })

      it('keeps one state for a row when concurrent writes give it different states under one summary log', async () => {
        const outcomes = await Promise.allSettled(
          Array.from({ length: CONCURRENT_WRITERS }, (_, i) =>
            repository.upsertSummaryLogRowStates(
              DEFAULT_LEDGER_ID,
              [buildSummaryLogRowStateEntry({ data: { tonnage: i + 1 } })],
              'log-1'
            )
          )
        )

        const refusals = outcomes.filter(
          (outcome) => outcome.status === 'rejected'
        )
        expect(refusals).toHaveLength(CONCURRENT_WRITERS - 1)
        for (const refusal of refusals) {
          expect(refusal.reason).toBeInstanceOf(SummaryLogRowStateConflictError)
        }
        expect(await storedStates('log-1')).toHaveLength(1)
      })

      it('accepts a different state for the same row under another ledger', async () => {
        await repository.upsertSummaryLogRowStates(
          DEFAULT_LEDGER_ID,
          [buildSummaryLogRowStateEntry()],
          'log-1'
        )
        const otherLedgerId = {
          ...DEFAULT_LEDGER_ID,
          registrationNumber: toRegistrationNumber('REG-2'),
          accreditationNumber: toAccreditationNumber('ACC-1')
        }

        await repository.upsertSummaryLogRowStates(
          otherLedgerId,
          [
            buildSummaryLogRowStateEntry({
              classification: excludedClassification
            })
          ],
          'log-1'
        )

        const [other] = await storedRowStates(
          repository,
          laggingStores,
          otherLedgerId,
          'log-1'
        )
        expect(other.classification).toEqual(excludedClassification)
      })

      it('accepts identical entries for one row in the same write', async () => {
        const entry = buildSummaryLogRowStateEntry()

        await repository.upsertSummaryLogRowStates(
          DEFAULT_LEDGER_ID,
          [entry, entry],
          'log-1'
        )

        expect(await storedStates('log-1')).toHaveLength(1)
      })
    })

    describe('membership-only-grows', () => {
      it('appends new submissions without dropping or reordering earlier ones', async () => {
        const entry = buildSummaryLogRowStateEntry()

        await repository.upsertSummaryLogRowStates(
          DEFAULT_LEDGER_ID,
          [entry],
          'log-1'
        )
        await repository.upsertSummaryLogRowStates(
          DEFAULT_LEDGER_ID,
          [entry],
          'log-2'
        )
        await repository.upsertSummaryLogRowStates(
          DEFAULT_LEDGER_ID,
          [entry],
          'log-3'
        )

        const [state] = await storedStates('log-3')
        expect(state.summaryLogIds).toEqual(['log-1', 'log-2', 'log-3'])
      })
    })

    describe('never-mutate', () => {
      it('leaves stored data and classification unchanged across recommits', async () => {
        const entry = buildSummaryLogRowStateEntry({
          data: { supplierName: 'Acme', tonnage: 10 }
        })

        await repository.upsertSummaryLogRowStates(
          DEFAULT_LEDGER_ID,
          [entry],
          'log-1'
        )
        const [first] = await storedStates('log-1')
        await repository.upsertSummaryLogRowStates(
          DEFAULT_LEDGER_ID,
          [entry],
          'log-2'
        )

        const [stored] = await storedStates('log-1', 'log-2')
        expect(stored.data).toEqual(first.data)
        expect(stored.classification).toEqual(first.classification)
      })

      it('does not let a caller change stored data by mutating its entry after the write', async () => {
        const entry = buildSummaryLogRowStateEntry({
          data: { supplierName: 'Acme', tonnage: 10 }
        })

        await repository.upsertSummaryLogRowStates(
          DEFAULT_LEDGER_ID,
          [entry],
          'log-1'
        )
        entry.data.tonnage = 999

        const [stored] = await storedStates('log-1')
        expect(stored.data.tonnage).toBe(10)
      })
    })
  })
}
