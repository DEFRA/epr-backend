import { http, HttpResponse } from 'msw'
import { vi } from 'vitest'

import { toSummaryLogFileId, toSummaryLogId } from '#domain/summary-logs/ids.js'
import {
  SUMMARY_LOG_STATUS,
  UPLOAD_STATUS
} from '#domain/summary-logs/status.js'
import { PermanentError } from '#server/queue-consumer/permanent-error.js'
import { setupAuthContext } from '#vite/helpers/setup-auth-mocking.js'

import {
  asOperator,
  buildPostUrl,
  buildSubmitUrl,
  createExporterRowValues,
  createUploadPayload,
  createWasteBalanceMeta,
  EXPORTER_HEADERS,
  ledgerIdOf,
  pollForValidation,
  pollWhileStatus,
  setupWasteBalanceIntegrationEnvironment
} from './integration-test-helpers.js'

/** @typedef {Awaited<ReturnType<typeof setupWasteBalanceIntegrationEnvironment>>} Env */

describe('Validation saves what submission will commit', () => {
  const { getServer } = setupAuthContext()

  beforeEach(() => {
    getServer().use(
      http.post(
        'http://localhost:3001/v1/organisations/:orgId/registrations/:regId/summary-logs/:summaryLogId/upload-completed',
        () => HttpResponse.json({ success: true }, { status: 200 })
      )
    )
  })

  /** @param {Record<string, unknown>[]} rows */
  const exportedLoads = (rows) => ({
    RECEIVED_LOADS_FOR_EXPORT: {
      location: { sheet: 'Received', row: 7, column: 'A' },
      headers: EXPORTER_HEADERS,
      rows: rows.map((row, index) => ({
        rowNumber: 8 + index,
        values: createExporterRowValues(row)
      }))
    }
  })

  /** @param {string} summaryLogId */
  const fileIdOf = (summaryLogId) => `file-${summaryLogId}`

  /**
   * @param {Env} env
   * @param {string} summaryLogId
   * @param {Record<string, unknown>[]} rows
   */
  const upload = async (env, summaryLogId, rows) => {
    const { server, fileDataMap, organisationId, registrationId } = env
    fileDataMap[fileIdOf(summaryLogId)] = {
      meta: createWasteBalanceMeta('EXPORTER'),
      data: exportedLoads(rows)
    }

    await server.inject({
      method: 'POST',
      url: buildPostUrl(summaryLogId),
      payload: createUploadPayload(
        organisationId,
        registrationId,
        UPLOAD_STATUS.COMPLETE,
        fileIdOf(summaryLogId),
        'waste-data.xlsx'
      )
    })

    return pollForValidation(server, summaryLogId)
  }

  /**
   * @param {Env} env
   * @param {string} summaryLogId
   */
  const submit = async ({ server }, summaryLogId) => {
    await server.inject({
      method: 'POST',
      url: buildSubmitUrl(summaryLogId),
      ...asOperator()
    })

    return pollWhileStatus(server, summaryLogId, {
      waitWhile: SUMMARY_LOG_STATUS.SUBMITTING
    })
  }

  /**
   * @param {Env} env
   * @param {string} summaryLogId
   */
  const storedLog = async (env, summaryLogId) =>
    (await env.summaryLogsRepository.findById(toSummaryLogId(summaryLogId)))
      ?.summaryLog

  it('counts loads added and adjusted since the latest submission', async () => {
    const env = await setupWasteBalanceIntegrationEnvironment({
      processingType: 'exporter'
    })
    expect(
      await upload(env, 'sl-first', [
        { rowId: 5001, exportTonnage: 100 },
        { rowId: 5002, exportTonnage: 100 }
      ])
    ).toBe(SUMMARY_LOG_STATUS.VALIDATED)
    expect(await submit(env, 'sl-first')).toBe(SUMMARY_LOG_STATUS.SUBMITTED)

    expect(
      await upload(env, 'sl-second', [
        { rowId: 5001, exportTonnage: 100 },
        { rowId: 5002, exportTonnage: 80 },
        { rowId: 5003, exportTonnage: 30 }
      ])
    ).toBe(SUMMARY_LOG_STATUS.VALIDATED)

    expect((await storedLog(env, 'sl-second'))?.commit).toStrictEqual({
      rowStatesWritten: true,
      contextHash: expect.stringMatching(/^[0-9a-f]{64}$/),
      payload: { creditTotal: 210, decemberCreditTotal: 0 },
      counts: { created: 1, updated: 1, decemberWasteRowCount: 0 }
    })
  })

  it('saves nothing for submission when the upload is invalid', async () => {
    const env = await setupWasteBalanceIntegrationEnvironment({
      processingType: 'exporter'
    })

    expect(
      await upload(env, 'sl-invalid', [
        { rowId: 6001, exportTonnage: 'not a number' }
      ])
    ).toBe(SUMMARY_LOG_STATUS.INVALID)

    expect(await storedLog(env, 'sl-invalid')).not.toHaveProperty('commit')
    expect(
      await env.summaryLogRowStatesRepository.findWasteRecordStatesForSummaryLog(
        ledgerIdOf(env),
        toSummaryLogFileId(fileIdOf('sl-invalid'))
      )
    ).toEqual([])
  })

  /**
   * @param {Env} env
   * @param {string} summaryLogId
   * @param {Record<string, unknown>[]} rows
   */
  const uploadFailingAfterRowWrite = async (env, summaryLogId, rows) => {
    vi.spyOn(env.summaryLogsRepository, 'update').mockRejectedValueOnce(
      new Error('lost connection before the log was marked validated')
    )
    env.fileDataMap[fileIdOf(summaryLogId)] = {
      meta: createWasteBalanceMeta('EXPORTER'),
      data: exportedLoads(rows)
    }
    await env.server.inject({
      method: 'POST',
      url: buildPostUrl(summaryLogId),
      payload: createUploadPayload(
        env.organisationId,
        env.registrationId,
        UPLOAD_STATUS.COMPLETE,
        fileIdOf(summaryLogId),
        'waste-data.xlsx'
      )
    })
    expect((await storedLog(env, summaryLogId))?.status).toBe(
      SUMMARY_LOG_STATUS.VALIDATING
    )
  }

  /** @param {Env} env */
  const suspendAccreditationFromBeforeTheLoads = (env) => {
    const { organisationReadRepository, registrationNumber, year } = env
    const served = organisationReadRepository.findByOrganisationNumber
    vi.spyOn(
      organisationReadRepository,
      'findByOrganisationNumber'
    ).mockImplementation(async (...args) => {
      const organisation = await served(...args)
      if (!organisation) {
        return organisation
      }
      const { status } =
        organisation.registrations[registrationNumber].accreditations[year]
      status.current = 'suspended'
      status.timeline.push({
        status: 'suspended',
        at: '2025-12-31T00:00:00.000Z'
      })
      return organisation
    })
  }

  it('validates on retry when an earlier attempt saved the same rows', async () => {
    const env = await setupWasteBalanceIntegrationEnvironment({
      processingType: 'exporter'
    })
    await uploadFailingAfterRowWrite(env, 'sl-retried', [
      { rowId: 7001, exportTonnage: 100 }
    ])

    await env.validateSummaryLog(toSummaryLogId('sl-retried'))

    expect(await pollForValidation(env.server, 'sl-retried')).toBe(
      SUMMARY_LOG_STATUS.VALIDATED
    )
    expect(
      await env.summaryLogRowStatesRepository.findWasteRecordStatesForSummaryLog(
        ledgerIdOf(env),
        toSummaryLogFileId(fileIdOf('sl-retried'))
      )
    ).toHaveLength(1)
  })

  it('leaves a row write that fails for another reason to be retried', async () => {
    const env = await setupWasteBalanceIntegrationEnvironment({
      processingType: 'exporter'
    })
    await uploadFailingAfterRowWrite(env, 'sl-retried', [
      { rowId: 7001, exportTonnage: 100 }
    ])
    const lostConnection = new Error('lost connection during the row write')
    vi.spyOn(
      env.summaryLogRowStatesRepository,
      'upsertSummaryLogRowStates'
    ).mockRejectedValueOnce(lostConnection)

    await expect(
      env.validateSummaryLog(toSummaryLogId('sl-retried'))
    ).rejects.toBe(lostConnection)
  })

  it('fails permanently when the context changes between an earlier attempt and its retry', async () => {
    const env = await setupWasteBalanceIntegrationEnvironment({
      processingType: 'exporter'
    })
    await uploadFailingAfterRowWrite(env, 'sl-retried', [
      { rowId: 7001, exportTonnage: 100 }
    ])
    const heldRows = () =>
      env.summaryLogRowStatesRepository.findWasteRecordStatesForSummaryLog(
        ledgerIdOf(env),
        toSummaryLogFileId(fileIdOf('sl-retried'))
      )
    const heldBeforeRetry = await heldRows()
    suspendAccreditationFromBeforeTheLoads(env)

    const retry = env.validateSummaryLog(toSummaryLogId('sl-retried'))

    await expect(retry).rejects.toBeInstanceOf(PermanentError)
    await expect(retry).rejects.toThrow(
      /row 7001 that this write does not reproduce/
    )
    expect(await heldRows()).toEqual(heldBeforeRetry)
  })
})
