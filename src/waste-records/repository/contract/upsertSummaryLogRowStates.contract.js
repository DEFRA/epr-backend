import { describe, beforeEach, expect } from 'vitest'

import { ROW_OUTCOME } from '#domain/summary-logs/table-schemas/validation-pipeline.js'
import { WASTE_RECORD_TYPE } from '#domain/waste-records/model.js'

import { SummaryLogRowStateConflictError } from '../port.js'

import {
  buildRowStateLink,
  buildSummaryLogRowStateEntry,
  DEFAULT_LEDGER_ID
} from '../test-data.js'

const LINK = buildRowStateLink()

const excludedClassification = {
  outcome: ROW_OUTCOME.EXCLUDED,
  reasons: [{ code: 'PRN_ISSUED' }],
  transactionAmount: 0
}

export const testUpsertSummaryLogRowStatesBehaviour = (it) => {
  describe('upsertSummaryLogRowStates', () => {
    let repository

    beforeEach((/** @type {*} */ { summaryLogRowStatesRepository }) => {
      repository = summaryLogRowStatesRepository()
    })

    /**
     * The distinct state documents the default ledger's submissions hold, in
     * the order they were stored.
     *
     * @param {...string} summaryLogIds
     */
    const storedStates = async (...summaryLogIds) => {
      const byId = new Map()
      for (const summaryLogId of summaryLogIds) {
        const states = await repository.findRowStatesForSummaryLogFile(
          DEFAULT_LEDGER_ID.organisationNumber,
          DEFAULT_LEDGER_ID.registrationNumber,
          summaryLogId
        )
        for (const state of states) {
          byId.set(state.id, state)
        }
      }
      return [...byId.values()]
    }

    it('inserts a new state document for a previously unseen row', async () => {
      const [state] = await repository.upsertSummaryLogRowStates(
        DEFAULT_LEDGER_ID,
        [buildSummaryLogRowStateEntry()],
        'log-1'
      )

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

    it('returns an empty list when the submission has no rows', async () => {
      expect(
        await repository.upsertSummaryLogRowStates(
          DEFAULT_LEDGER_ID,
          [],
          'log-1'
        )
      ).toEqual([])
    })

    it('returns one state document per entry, in input order', async () => {
      const states = await repository.upsertSummaryLogRowStates(
        DEFAULT_LEDGER_ID,
        [
          buildSummaryLogRowStateEntry({ rowId: 'row-a' }),
          buildSummaryLogRowStateEntry({ rowId: 'row-b' }),
          buildSummaryLogRowStateEntry({ rowId: 'row-c' })
        ],
        'log-1'
      )

      expect(states.map((s) => s.rowId)).toEqual(['row-a', 'row-b', 'row-c'])
    })

    it('stores a registered-only state with a null accreditation number', async () => {
      const [state] = await repository.upsertSummaryLogRowStates(
        { ...DEFAULT_LEDGER_ID, accreditationNumber: null },
        [buildSummaryLogRowStateEntry()],
        'log-1'
      )

      expect(state.accreditationNumber).toBeNull()
    })

    describe('content-match dedup', () => {
      it('reuses the existing document when an unchanged row recommits, growing membership', async () => {
        const entry = buildSummaryLogRowStateEntry()

        const [first] = await repository.upsertSummaryLogRowStates(
          DEFAULT_LEDGER_ID,
          [entry],
          'log-1'
        )
        const [second] = await repository.upsertSummaryLogRowStates(
          DEFAULT_LEDGER_ID,
          [entry],
          'log-2'
        )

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

        const [first] = await repository.upsertSummaryLogRowStates(
          DEFAULT_LEDGER_ID,
          [entry],
          'log-1'
        )
        const [second] = await repository.upsertSummaryLogRowStates(
          DEFAULT_LEDGER_ID,
          [entry],
          'log-2'
        )

        expect(second.id).toBe(first.id)
        expect(second.link).toEqual(LINK)
      })

      it('reuses the original document when a row reverts A→B→A', async () => {
        const stateA = buildSummaryLogRowStateEntry({ data: { tonnage: 10 } })
        const stateB = buildSummaryLogRowStateEntry({ data: { tonnage: 20 } })

        const [a1] = await repository.upsertSummaryLogRowStates(
          DEFAULT_LEDGER_ID,
          [stateA],
          'log-1'
        )
        await repository.upsertSummaryLogRowStates(
          DEFAULT_LEDGER_ID,
          [stateB],
          'log-2'
        )
        const [a3] = await repository.upsertSummaryLogRowStates(
          DEFAULT_LEDGER_ID,
          [stateA],
          'log-3'
        )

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
          registrationNumber: 'REG-2',
          accreditationNumber: 'ACC-1'
        }
        await repository.upsertSummaryLogRowStates(
          otherLedgerId,
          [entry],
          'log-2'
        )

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
            entry,
            buildSummaryLogRowStateEntry({
              wasteRecordType: WASTE_RECORD_TYPE.PROCESSED
            })
          ],
          'log-1'
        )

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
        const [state] = await repository.upsertSummaryLogRowStates(
          DEFAULT_LEDGER_ID,
          [entry],
          'log-1'
        )

        expect(state.summaryLogIds).toEqual(['log-1'])
        expect(await storedStates('log-1')).toHaveLength(1)
      })
    })

    describe('one-state-per-row-per-summary-log', () => {
      it('refuses a second state for a row the summary log already holds', async () => {
        const [held] = await repository.upsertSummaryLogRowStates(
          DEFAULT_LEDGER_ID,
          [buildSummaryLogRowStateEntry()],
          'log-1'
        )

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

        expect(await storedStates('log-1')).toEqual([held])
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

      it('completes a write that an earlier attempt left part-done', async () => {
        const rowA = buildSummaryLogRowStateEntry({ rowId: 'row-a' })
        const rowB = buildSummaryLogRowStateEntry({ rowId: 'row-b' })
        await repository.upsertSummaryLogRowStates(
          DEFAULT_LEDGER_ID,
          [rowA],
          'log-1'
        )

        await repository.upsertSummaryLogRowStates(
          DEFAULT_LEDGER_ID,
          [rowA, rowB],
          'log-1'
        )

        const stored = await storedStates('log-1')
        expect(stored.map(({ rowId }) => rowId).sort()).toEqual([
          'row-a',
          'row-b'
        ])
        expect(stored.map(({ summaryLogIds }) => summaryLogIds)).toEqual([
          ['log-1'],
          ['log-1']
        ])
      })

      it('refuses a write that omits a row the summary log already holds', async () => {
        const rowA = buildSummaryLogRowStateEntry({ rowId: 'row-a' })
        const rowB = buildSummaryLogRowStateEntry({ rowId: 'row-b' })
        const held = await repository.upsertSummaryLogRowStates(
          DEFAULT_LEDGER_ID,
          [rowA, rowB],
          'log-1'
        )

        await expect(
          repository.upsertSummaryLogRowStates(
            DEFAULT_LEDGER_ID,
            [rowA],
            'log-1'
          )
        ).rejects.toBeInstanceOf(SummaryLogRowStateConflictError)

        expect(await storedStates('log-1')).toEqual(held)
      })

      it('refuses an empty write when the summary log already holds rows', async () => {
        const held = await repository.upsertSummaryLogRowStates(
          DEFAULT_LEDGER_ID,
          [buildSummaryLogRowStateEntry()],
          'log-1'
        )

        await expect(
          repository.upsertSummaryLogRowStates(DEFAULT_LEDGER_ID, [], 'log-1')
        ).rejects.toBeInstanceOf(SummaryLogRowStateConflictError)

        expect(await storedStates('log-1')).toEqual(held)
      })

      it('accepts a different state for the same row under another ledger', async () => {
        await repository.upsertSummaryLogRowStates(
          DEFAULT_LEDGER_ID,
          [buildSummaryLogRowStateEntry()],
          'log-1'
        )
        const otherLedgerId = {
          ...DEFAULT_LEDGER_ID,
          registrationNumber: 'REG-2',
          accreditationNumber: 'ACC-1'
        }

        const [other] = await repository.upsertSummaryLogRowStates(
          otherLedgerId,
          [
            buildSummaryLogRowStateEntry({
              classification: excludedClassification
            })
          ],
          'log-1'
        )

        expect(other.classification).toEqual(excludedClassification)
      })

      it('accepts identical entries for one row in the same write', async () => {
        const entry = buildSummaryLogRowStateEntry()

        const [first, second] = await repository.upsertSummaryLogRowStates(
          DEFAULT_LEDGER_ID,
          [entry, entry],
          'log-1'
        )

        expect(second.id).toBe(first.id)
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
        const [state] = await repository.upsertSummaryLogRowStates(
          DEFAULT_LEDGER_ID,
          [entry],
          'log-3'
        )

        expect(state.summaryLogIds).toEqual(['log-1', 'log-2', 'log-3'])
      })
    })

    describe('never-mutate', () => {
      it('leaves stored data and classification unchanged across recommits', async () => {
        const entry = buildSummaryLogRowStateEntry({
          data: { supplierName: 'Acme', tonnage: 10 }
        })

        const [first] = await repository.upsertSummaryLogRowStates(
          DEFAULT_LEDGER_ID,
          [entry],
          'log-1'
        )
        await repository.upsertSummaryLogRowStates(
          DEFAULT_LEDGER_ID,
          [entry],
          'log-2'
        )

        const [stored] = await storedStates('log-1', 'log-2')
        expect(stored.data).toEqual(first.data)
        expect(stored.classification).toEqual(first.classification)
      })

      it('does not retroactively mutate documents already returned to a caller', async () => {
        const entry = buildSummaryLogRowStateEntry()

        const [first] = await repository.upsertSummaryLogRowStates(
          DEFAULT_LEDGER_ID,
          [entry],
          'log-1'
        )
        await repository.upsertSummaryLogRowStates(
          DEFAULT_LEDGER_ID,
          [entry],
          'log-2'
        )

        expect(first.summaryLogIds).toEqual(['log-1'])
      })

      it('does not let a mutated caller copy bleed back into storage', async () => {
        const [returned] = await repository.upsertSummaryLogRowStates(
          DEFAULT_LEDGER_ID,
          [buildSummaryLogRowStateEntry()],
          'log-1'
        )
        returned.data.tonnage = 999
        returned.summaryLogIds.push('log-injected')

        const [stored] = await storedStates('log-1')
        expect(stored.data.tonnage).toBe(10)
        expect(stored.summaryLogIds).toEqual(['log-1'])
      })
    })
  })
}
