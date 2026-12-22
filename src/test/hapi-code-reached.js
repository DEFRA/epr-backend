import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

import { Linter } from 'eslint'

/**
 * @import { Rule } from 'eslint'
 * @import { ExportAllDeclaration, ExportNamedDeclaration, ImportDeclaration, ImportExpression } from 'estree'
 */

const resolveFromRoot = createRequire(path.resolve('package.json')).resolve

/** @typedef {{ kind: string, pattern: RegExp }} Refusal */

const ROUTE = 'a route'
const PLUGIN = 'a plugin'
const ADAPTER = 'an adapter'
const TOOLKIT_FUNCTION = 'a function that takes the request toolkit'
const COMPUTED_PATH = 'an import of a computed path'

/** @type {Refusal[]} */
const REFUSED_FILES = [
  { kind: ROUTE, pattern: /\/routes\// },
  {
    kind: PLUGIN,
    pattern: /^src\/(plugins|server)\/|[/.-]plugin\.js$/
  },
  {
    kind: ADAPTER,
    pattern: /^src\/adapters\/|[/.-](mongodb|inmemory|s3)[^/]*\.js$/
  }
]

const ALLOWED_HAPI_PACKAGES = new Set(['@hapi/boom', '@defra/hapi-tracing'])

/** @type {Refusal[]} */
const REFUSED_PACKAGES = [
  { kind: 'Hapi', pattern: /^@hapi\/|^(@[^/]+\/)?hapi-/ },
  {
    kind: ADAPTER,
    pattern:
      /^(mongodb|mongo-locks|sqs-consumer|notifications-node-client)$|^@aws-sdk\//
  }
]

const linter = new Linter()

/**
 * What a file imports, and the Hapi code it holds whatever its name.
 *
 * @param {string} file
 * @param {string} source
 */
const readModule = (file, source) => {
  /** @type {string[]} */
  const imports = []

  /** @type {Rule.RuleModule} */
  const rule = {
    create: (context) => {
      /** @param {ImportDeclaration | ExportNamedDeclaration | ExportAllDeclaration | ImportExpression} node */
      const follow = ({ source: imported }) => {
        if (!imported) {
          return
        }
        if (imported.type === 'Literal' && typeof imported.value === 'string') {
          imports.push(imported.value)
        } else {
          context.report({
            node: imported,
            message: COMPUTED_PATH
          })
        }
      }
      return {
        ImportDeclaration: follow,
        ExportNamedDeclaration: follow,
        ExportAllDeclaration: follow,
        ImportExpression: follow,
        ':function > Identifier.params[name=/^_?h$/]': (
          /** @type {Rule.Node} */ node
        ) => context.report({ node, message: TOOLKIT_FUNCTION }),
        ObjectExpression: (node) => {
          const keys = new Set(
            node.properties.map((property) =>
              property.type === 'Property' && property.key.type === 'Identifier'
                ? property.key.name
                : null
            )
          )
          if (keys.has('register')) {
            context.report({ node, message: PLUGIN })
          }
          if (keys.has('method') && keys.has('path')) {
            context.report({ node, message: ROUTE })
          }
        }
      }
    }
  }

  const problems = linter.verify(
    source,
    {
      languageOptions: { ecmaVersion: 'latest', sourceType: 'module' },
      plugins: { local: { rules: { read: rule } } },
      rules: { 'local/read': 'error' }
    },
    { filename: file, allowInlineConfig: false }
  )

  return { imports, held: problems.map(({ message }) => message) }
}

/** @type {Map<string, ReturnType<typeof readModule>>} */
const modulesOnDisk = new Map()

/** @param {string} file */
const readModuleOnDisk = (file) => {
  const known = modulesOnDisk.get(file)
  if (known) {
    return known
  }
  const read = readModule(file, readFileSync(file, 'utf8'))
  modulesOnDisk.set(file, read)
  return read
}

/**
 * @param {string} specifier
 * @param {string} importer
 * @returns {string | null} the file's path from the repo root, or null for a package
 */
const resolveFile = (specifier, importer) => {
  if (specifier.startsWith('.')) {
    return path.join(path.dirname(importer), specifier)
  }
  return specifier.startsWith('#')
    ? path.relative('.', resolveFromRoot(specifier))
    : null
}

/**
 * @param {Refusal[]} refusals
 * @param {string} name
 */
const kindOf = (refusals, name) =>
  refusals.find(({ pattern }) => pattern.test(name))?.kind

/**
 * Follows a file's imports all the way down and lists each piece of Hapi code
 * they reach, with the chain of files that leads to it. src/modules.md says
 * what counts as Hapi code.
 *
 * @param {string} entry
 * @param {Record<string, string>} [probes] the source of files that are not on disk
 * @returns {string[]}
 */
export const hapiCodeReachedFrom = (entry, probes = {}) => {
  /** @type {string[]} */
  const reached = []
  const seen = new Set([entry])

  /**
   * @param {string} file
   * @param {string[]} importers
   */
  const visit = (file, importers) => {
    const chain = [...importers, file]
    /** @param {string} kind */
    const refuse = (kind) => reached.push(`${chain.join(' > ')}: ${kind}`)

    const kind = kindOf(REFUSED_FILES, file)
    if (kind) {
      refuse(kind)
      return
    }
    if (file.endsWith('.json')) {
      return
    }

    const probe = probes[file]
    const { imports, held } =
      probe === undefined ? readModuleOnDisk(file) : readModule(file, probe)
    new Set(held).forEach(refuse)

    for (const specifier of imports) {
      const target = resolveFile(specifier, file)
      if (target === null) {
        const packageKind = ALLOWED_HAPI_PACKAGES.has(specifier)
          ? undefined
          : kindOf(REFUSED_PACKAGES, specifier)
        if (packageKind) {
          refuse(`${packageKind}, by loading ${specifier}`)
        }
      } else if (!seen.has(target)) {
        seen.add(target)
        visit(target, chain)
      }
    }
  }

  visit(entry, [])
  return reached
}
