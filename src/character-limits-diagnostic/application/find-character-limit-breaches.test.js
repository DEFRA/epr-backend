import { toYear } from '#common/helpers/dates/year.js'
import { PROCESSING_TYPES } from '#domain/summary-logs/meta-fields.js'
import { buildLedgerId } from '#waste-balances/test-support.js'
import { WASTE_RECORD_TYPE } from '#waste-records/index.js'
import { buildSummaryLogRowStateEntry } from '#waste-records/test-support.js'
import {
  createRepositories,
  exportedLoad,
  submit as submitTo
} from '#character-limits-diagnostic/character-limits-test-helpers.js'

import { findCharacterLimitBreaches } from './find-character-limit-breaches.js'

/** @import { Repositories } from '#character-limits-diagnostic/character-limits-test-helpers.js' */
/** @import { WasteBalanceLedgerId } from '#waste-balances/repository/ledger-schema.js' */
/** @import { SummaryLogRowStateEntry } from '#waste-records/index.js' */

describe('findCharacterLimitBreaches', () => {
  /** @type {Repositories} */
  let repositories

  beforeEach(() => {
    repositories = createRepositories()
  })

  /**
   * @param {WasteBalanceLedgerId} ledgerId
   * @param {number} number
   * @param {string} summaryLogId
   * @param {SummaryLogRowStateEntry[]} rows
   */
  const submit = (ledgerId, number, summaryLogId, rows) =>
    submitTo(repositories, ledgerId, { number, summaryLogId, rows })

  const find = (testOrganisationNumbers = new Set()) =>
    findCharacterLimitBreaches({ ...repositories, testOrganisationNumbers })

  it('flags a 2026 value longer than its column allows in the 2027 template', async () => {
    const ledgerId = buildLedgerId()
    await submit(ledgerId, 1, 'log-1', [
      exportedLoad('row-1', { YOUR_REFERENCE: 'R'.repeat(25) }),
      exportedLoad('row-2', { YOUR_REFERENCE: 'R'.repeat(20) })
    ])

    expect(await find()).toStrictEqual({
      ledgers: 1,
      rows: 2,
      columnsOverLimit: 1,
      breaches: [
        {
          ...ledgerId,
          processingType: PROCESSING_TYPES.EXPORTER,
          tableName: 'RECEIVED_LOADS_FOR_EXPORT',
          field: 'YOUR_REFERENCE',
          testOrganisation: false,
          limit: 20,
          longest: 25,
          rowCount: 1
        }
      ]
    })
  })

  it("reports test organisations' breaches but leaves them out of the counts", async () => {
    const testLedgerId = buildLedgerId()
    await submit(testLedgerId, 1, 'log-1', [
      exportedLoad('row-1', { YOUR_REFERENCE: 'R'.repeat(25) })
    ])

    expect(
      await find(new Set([testLedgerId.organisationNumber]))
    ).toStrictEqual({
      ledgers: 0,
      rows: 0,
      columnsOverLimit: 0,
      breaches: [
        expect.objectContaining({
          field: 'YOUR_REFERENCE',
          testOrganisation: true
        })
      ]
    })
  })

  it('groups the rows over a limit by column, keeping the longest', async () => {
    await submit(buildLedgerId(), 1, 'log-1', [
      exportedLoad('row-1', {
        YOUR_REFERENCE: 'R'.repeat(22),
        CONTAINER_NUMBER: 'C'.repeat(21)
      }),
      exportedLoad('row-2', { YOUR_REFERENCE: 'R'.repeat(31) })
    ])

    const { breaches } = await find()

    expect(breaches).toHaveLength(2)
    expect(breaches).toStrictEqual(
      expect.arrayContaining([
        expect.objectContaining({
          field: 'CONTAINER_NUMBER',
          longest: 21,
          rowCount: 1
        }),
        expect.objectContaining({
          field: 'YOUR_REFERENCE',
          longest: 31,
          rowCount: 2
        })
      ])
    )
  })

  it('still flags a value over its limit when the row breaks other 2027 rules', async () => {
    await submit(buildLedgerId(), 1, 'log-1', [
      exportedLoad('row-1', {
        DESCRIPTION_WASTE: 'Not a 2027 waste description',
        YOUR_REFERENCE: 'R'.repeat(25)
      })
    ])

    expect((await find()).breaches).toStrictEqual([
      expect.objectContaining({ field: 'YOUR_REFERENCE', longest: 25 })
    ])
  })

  it('counts a value over two maximums once, against the tighter limit', async () => {
    await submit(buildLedgerId(), 1, 'log-1', [
      exportedLoad('row-1', { CONTAINER_NUMBER: 'C'.repeat(101) })
    ])

    expect((await find()).breaches).toStrictEqual([
      expect.objectContaining({
        field: 'CONTAINER_NUMBER',
        limit: 20,
        longest: 101,
        rowCount: 1
      })
    ])
  })

  it("reads only each ledger's latest submission", async () => {
    const ledgerId = buildLedgerId()
    await submit(ledgerId, 1, 'log-old', [
      exportedLoad('row-1', { YOUR_REFERENCE: 'R'.repeat(25) })
    ])
    await submit(ledgerId, 2, 'log-new', [
      exportedLoad('row-1', { YOUR_REFERENCE: 'short' })
    ])

    expect(await find()).toStrictEqual({
      ledgers: 1,
      rows: 1,
      columnsOverLimit: 0,
      breaches: []
    })
  })

  it('checks registered-only ledgers too', async () => {
    const ledgerId = buildLedgerId({ accreditationNumber: null })
    await submit(ledgerId, 1, 'log-1', [
      buildSummaryLogRowStateEntry({
        wasteRecordType: WASTE_RECORD_TYPE.EXPORTED,
        processingType: PROCESSING_TYPES.EXPORTER_REGISTERED_ONLY,
        data: { CONTAINER_NUMBER: 'C'.repeat(21) }
      })
    ])

    expect((await find()).breaches).toStrictEqual([
      expect.objectContaining({
        accreditationNumber: null,
        tableName: 'LOADS_EXPORTED',
        field: 'CONTAINER_NUMBER',
        longest: 21
      })
    ])
  })

  it('ignores ledgers for any year but 2026', async () => {
    await submit(buildLedgerId({ year: toYear(2027) }), 1, 'log-2027', [
      exportedLoad('row-1', { YOUR_REFERENCE: 'R'.repeat(25) })
    ])

    expect(await find()).toStrictEqual({
      ledgers: 0,
      rows: 0,
      columnsOverLimit: 0,
      breaches: []
    })
  })
})
