import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { createInterface } from 'node:readline'

const globalSetup = new URL(
  './global-setup-mongo-run-folder.js',
  import.meta.url
)

const runWithOneServer = `
  import { mkdirSync } from 'node:fs'
  import { MongoMemoryServer } from 'mongodb-memory-server'
  import setup from '${globalSetup.href}'

  setup({
    provide: async (_key, folder) => {
      const dbPath = folder + '/db'
      mkdirSync(dbPath)
      const server = await MongoMemoryServer.create({
        instance: { dbPath, args: ['--nounixsocket'] }
      })
      const { pid } = server.instanceInfo.instance.mongodProcess
      console.log(JSON.stringify({ folder, pid }))
    }
  })
  process.stdin.resume().once('end', () => process.exit())
`

const startRun = async () => {
  const run = spawn(
    process.execPath,
    ['--input-type=module', '--eval', runWithOneServer],
    { stdio: ['pipe', 'pipe', 'inherit'] }
  )
  const exited = once(run, 'exit')
  const [line] = await Promise.race([
    once(createInterface(run.stdout), 'line'),
    exited.then(([code]) => {
      throw new Error(`The run exited with ${code} before its server started`)
    })
  ])
  return { run, exited, ...JSON.parse(line) }
}

/** @param {number} pid */
const isRunning = (pid) => {
  try {
    return process.kill(pid, 0)
  } catch {
    return false
  }
}

describe('the folder a test run keeps its MongoDB servers in', () => {
  it('is removed when the run ends, once its servers are stopped', async () => {
    const { run, exited, folder, pid } = await startRun()
    expect(existsSync(folder)).toBe(true)

    run.stdin.end()
    await exited

    expect(existsSync(folder)).toBe(false)
    await vi.waitUntil(() => !isRunning(pid), { timeout: 500 })
  })

  // Ctrl-C on `npm test` reaches Vitest twice: from the terminal and from npm.
  it.each([
    ['SIGINT', 130],
    ['SIGTERM', 143],
    ['SIGHUP', 129]
  ])(
    'is removed when %s stops the run, even sent twice',
    async (signal, exitCode) => {
      const { run, exited, folder, pid } = await startRun()

      run.kill(signal)
      run.kill(signal)

      await expect(exited).resolves.toEqual([exitCode, null])
      expect(existsSync(folder)).toBe(false)
      await vi.waitUntil(() => !isRunning(pid), { timeout: 500 })
    }
  )
})
