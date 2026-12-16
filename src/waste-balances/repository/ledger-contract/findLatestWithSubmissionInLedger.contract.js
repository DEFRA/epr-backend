import { describe, beforeEach, expect } from 'vitest'

import { toSummaryLogFileId } from '#summary-logs/domain/ids.js'
import { anotherOrganisationNumber } from '#waste-records/test-support.js'

import {
  buildLedgerEvent,
  buildLedgerId,
  buildPrnCreatedEvent
} from '../ledger-test-helpers.js'

const LEDGER = buildLedgerId({
  registrationNumber: 'REG-head',
  accreditationNumber: 'ACC-head'
})

/**
 * @param {number} number
 * @param {string} summaryLogId
 */
const submission = (number, summaryLogId) =>
  buildLedgerEvent({
    ...LEDGER,
    number,
    payload: {
      summaryLogId: toSummaryLogFileId(summaryLogId),
      creditTotal: 100
    }
  })

export const testFindLatestWithSubmissionInLedgerBehaviour = (it) => {
  describe('findLatestWithSubmissionInLedger', () => {
    /** @type {import('../ledger-port.js').WasteBalanceLedgerRepository} */
    let repository

    beforeEach(
      async (
        /** @type {{ ledgerRepository: import('../ledger-port.js').WasteBalanceLedgerRepositoryFactory }} */ {
          ledgerRepository
        }
      ) => {
        repository = await ledgerRepository()
      }
    )

    it('returns null when the ledger is empty', async () => {
      expect(
        await repository.findLatestWithSubmissionInLedger(LEDGER)
      ).toBeNull()
    })

    it('returns the latest event and the latest submission before it', async () => {
      const [, latestSubmission, latest] = await repository.appendEvents([
        submission(1, 'log-1'),
        submission(2, 'log-2'),
        buildPrnCreatedEvent({ ...LEDGER, number: 3 })
      ])

      expect(await repository.findLatestWithSubmissionInLedger(LEDGER)).toEqual(
        { latest, latestSubmission }
      )
    })

    it('returns one event as both when the latest event is a submission', async () => {
      const [, latest] = await repository.appendEvents([
        submission(1, 'log-1'),
        submission(2, 'log-2')
      ])

      expect(await repository.findLatestWithSubmissionInLedger(LEDGER)).toEqual(
        { latest, latestSubmission: latest }
      )
    })

    it('returns no submission when the ledger has none', async () => {
      const [latest] = await repository.appendEvents([
        buildPrnCreatedEvent({ ...LEDGER, number: 1 })
      ])

      expect(await repository.findLatestWithSubmissionInLedger(LEDGER)).toEqual(
        { latest, latestSubmission: null }
      )
    })

    it('reads no submission from another ledger', async () => {
      await repository.appendEvents([submission(1, 'log-1')])
      const otherLedger = buildLedgerId({
        registrationNumber: 'REG-other',
        accreditationNumber: 'ACC-other'
      })
      const [latest] = await repository.appendEvents([
        buildPrnCreatedEvent({ ...otherLedger, number: 1 })
      ])

      expect(
        await repository.findLatestWithSubmissionInLedger(otherLedger)
      ).toEqual({ latest, latestSubmission: null })
    })

    it('does not read a ledger named under a different organisation', async () => {
      await repository.appendEvents([submission(1, 'log-1')])

      expect(
        await repository.findLatestWithSubmissionInLedger({
          ...LEDGER,
          organisationNumber: anotherOrganisationNumber()
        })
      ).toBeNull()
    })
  })
}
