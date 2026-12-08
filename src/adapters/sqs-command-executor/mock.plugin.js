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
 * Runs each command once the writes made before it was sent have reached the
 * in-memory secondaries, as a command delivered through SQS usually runs.
 *
 * @template {Record<string, (...args: any[]) => Promise<unknown>>} Executor
 * @param {Executor} executor
 * @returns {Executor}
 */
const runAfterTheSendersWrites = (executor) =>
  /** @type {Executor} */ (
    Object.fromEntries(
      Object.entries(executor).map(([name, command]) => [
        name,
        async (/** @type {unknown[]} */ ...args) => {
          await settled()
          return command(...args)
        }
      ])
    )
  )

// No SQS - runs each command in the request that sends it.
// Exported as both names: mockSqsCommandExecutorPlugin for createTestServer,
// sqsCommandExecutorPlugin for vi.mock factory replacement.
export const mockSqsCommandExecutorPlugin = {
  name: 'sqs-command-executor',
  version: '1.0.0',

  /** @param {MockSqsCommandExecutorPluginOptions} [options] */
  register: (server, options = {}) => {
    const summaryLogsWorker = runAfterTheSendersWrites(
      options.summaryLogsWorker ?? createNoOpSummaryLogsExecutor()
    )
    const orsImportsWorker = runAfterTheSendersWrites(
      options.orsImportsWorker ?? createNoOpOrsImportsExecutor()
    )

    server.decorate('request', 'summaryLogsWorker', () => summaryLogsWorker, {
      apply: true
    })
    server.decorate('request', 'orsImportsWorker', () => orsImportsWorker, {
      apply: true
    })
  }
}

export { mockSqsCommandExecutorPlugin as sqsCommandExecutorPlugin }
