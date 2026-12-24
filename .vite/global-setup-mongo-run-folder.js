import { globSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/** @import { TestProject } from 'vitest/node' */

const stopSignals = /** @type {const} */ (['SIGINT', 'SIGTERM', 'SIGHUP'])

/**
 * A mongod whose folder is removed while it runs dumps core. Each keeps its
 * process id in its lock file, and empties the file when it stops. One that is
 * still starting has written no process id, so it is missed.
 * @param {string} folder
 */
const killServersIn = (folder) => {
  for (const lock of globSync('*/mongod.lock', { cwd: folder })) {
    try {
      const pid = Number(readFileSync(path.join(folder, lock), 'utf8'))
      if (pid) {
        process.kill(pid, 'SIGKILL')
      }
    } catch {
      // The server stopped, or its worker removed the folder, in the meantime.
    }
  }
}

/**
 * Give the run its own folder for its MongoDB servers, and remove it when
 * Vitest's main process exits. An interrupted run ends its workers before they
 * can stop their servers.
 *
 * Vitest handles only the first SIGINT or SIGTERM. A second, which npm sends
 * on Ctrl-C, would kill the process before the folder is gone.
 * @param {Pick<TestProject, 'provide'>} project
 */
export default ({ provide }) => {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'mongo-mem-run-'))

  process.once('exit', () => {
    killServersIn(folder)
    rmSync(folder, {
      recursive: true,
      force: true,
      maxRetries: 20,
      retryDelay: 50
    })
  })

  for (const signal of stopSignals) {
    process.on(signal, () => {
      // eslint-disable-next-line n/no-process-exit -- a signal handler must end the process itself
      process.exit(128 + os.constants.signals[signal])
    })
  }

  provide('mongoRunFolder', folder)
}
