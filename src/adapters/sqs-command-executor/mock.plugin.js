import { settled } from '#common/helpers/lagging-store.js'

/**
 * @typedef {Object} MockSqsCommandExecutorPluginOptions
 * @property {import('#domain/summary-logs/worker/port.js').SummaryLogsCommandExecutor} [summaryLogsWorker] - Mock executor to use
 * @property {import('#overseas-sites/index.js').OrsImportsCommandExecutor} [orsImportsWorker] - Mock executor to use
 */

/** @returns {import('#domain/summary-logs/worker/port.js').SummaryLogsCommandExecutor} */
const createNoOpSummaryLogsExecutor = () => ({
  validate: async () => {},
  submit: async () => {}
})

/** @returns {import('#overseas-sites/index.js').OrsImportsCommandExecutor} */
const createNoOpOrsImportsExecutor = () => ({
  importOverseasSites: async () => {}
})

/**
 * Runs a command once the writes made before it was sent have reached the
 * in-memory secondaries. This assumes SQS delivers a command after the
 * secondary has caught up with its sender's writes, which nothing guarantees.
 *
 * @template {unknown[]} Args
 * @template Result
 * @param {(...args: Args) => Promise<Result>} command
 * @returns {(...args: Args) => Promise<Result>}
 */
const afterTheSendersWrites =
  (command) =>
  async (...args) => {
    await settled()
    return command(...args)
  }

// No SQS - runs each command in the request that sends it.
// Exported as both names: mockSqsCommandExecutorPlugin for createTestServer,
// sqsCommandExecutorPlugin for vi.mock factory replacement.
export const mockSqsCommandExecutorPlugin = {
  name: 'sqs-command-executor',
  version: '1.0.0',

  /** @param {MockSqsCommandExecutorPluginOptions} [options] */
  register: (server, options = {}) => {
    const { validate, submit } =
      options.summaryLogsWorker ?? createNoOpSummaryLogsExecutor()

    /** @type {import('#domain/summary-logs/worker/port.js').SummaryLogsCommandExecutor} */
    const summaryLogsWorker = {
      validate: afterTheSendersWrites(validate),
      submit: afterTheSendersWrites(submit)
    }
    const orsImportsWorker =
      options.orsImportsWorker ?? createNoOpOrsImportsExecutor()

    server.decorate('request', 'summaryLogsWorker', () => summaryLogsWorker, {
      apply: true
    })
    server.decorate('request', 'orsImportsWorker', () => orsImportsWorker, {
      apply: true
    })
  }
}

export { mockSqsCommandExecutorPlugin as sqsCommandExecutorPlugin }
