import { execFile } from 'node:child_process'
import path from 'node:path'
import { promisify } from 'node:util'

/** @import {Configuration} from 'lint-staged' */

const execFileAsync = promisify(execFile)

/**
 * Runs a command. When it fails, lint-staged shows only the command's output,
 * as it does for a command given as a string.
 * @param {string} command
 * @param {string[]} args
 * @param {import('node:child_process').ExecFileOptions} [options]
 */
const run = async (command, args, options) => {
  try {
    return await execFileAsync(command, args, options)
  } catch (error) {
    const output = `${error.stdout ?? ''}${error.stderr ?? ''}`
    const failure = new Error(output || error.message)
    failure.stack = failure.message
    throw failure
  }
}

const OPENAPI_DOCUMENT = 'src/openapi/v1.json'

/**
 * Regenerates the OpenAPI document from the staged routes, and stages it.
 *
 * lint-staged stages what a task changes, except on a commit that names its
 * paths, such as `git commit <file>`. Git builds that commit in a temporary
 * index, and lint-staged stages only the files that matched a glob, which an
 * unstaged document did not. So this task stages the document in both the
 * temporary index and the index the commit leaves behind.
 *
 * This copies what lint-staged's `gitWorkflow.updateIndex` does for the files
 * it stages, and no test covers it, so re-check it when lint-staged changes.
 */
const generateOpenApiDocument = {
  title: 'npm run openapi',
  task: async () => {
    await run('npm', ['run', 'openapi', '--silent'])
    await run('git', ['add', OPENAPI_DOCUMENT])

    // A plain commit gives the hook the default index itself, while
    // `git commit -a` and a commit that names its paths give it a lock file
    const commitIndex = process.env.GIT_INDEX_FILE
    if (!commitIndex?.endsWith('.lock')) {
      return
    }

    const { stdout } = await run('git', [
      'rev-parse',
      '--path-format=absolute',
      '--git-path',
      'index.lock'
    ])
    const indexLeftBehind = stdout.trim()

    if (path.resolve(commitIndex) !== indexLeftBehind) {
      await run('git', ['add', OPENAPI_DOCUMENT], {
        env: { ...process.env, GIT_INDEX_FILE: indexLeftBehind }
      })
    }
  }
}

// The pre-commit hook runs these tasks one at a time, in this order, against
// the staged tree alone. It also passes deleted files, which the fixers skip.
/** @type {Configuration} */
export default {
  '**/*.{js,json,md}': 'prettier --write --no-error-on-unmatched-pattern',
  '{src,scripts}/**/*.js': [
    'npm run lint:fix -- --no-error-on-unmatched-pattern'
  ],
  '*': () => 'gitleaks protect --staged --no-banner --verbose',
  '{src/**/*.{js,json},package.json,package-lock.json}': generateOpenApiDocument
}
