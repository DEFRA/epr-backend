import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

import { Linter } from 'eslint'

/** @import { Rule } from 'eslint' */

/** @typedef {Extract<Rule.Node, { type: 'ImportDeclaration' | 'ExportNamedDeclaration' | 'ExportAllDeclaration' | 'ImportExpression' }>} ImportingNode */
/** @typedef {Extract<Rule.Node, { type: 'FunctionDeclaration' | 'FunctionExpression' | 'ArrowFunctionExpression' }>} FunctionNode */
/** @typedef {FunctionNode['params'][number]} Parameter */
/** @typedef {Extract<Extract<Rule.Node, { type: 'ObjectExpression' }>['properties'][number], { type: 'Property' }>} Property */

const resolveFromRoot = createRequire(path.resolve('package.json')).resolve

/** @typedef {{ kind: string, pattern: RegExp }} Refusal */

const ROUTE = 'a route'
const PLUGIN = 'a plugin'
const ADAPTER = 'an adapter'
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
      /^(mongodb|mongo-locks|sqs-consumer|notifications-node-client)(\/|$)|^@aws-sdk\//
  }
]

/** @type {Refusal[]} */
const REFUSED_PARAMETERS = [
  { kind: 'a function that takes the request toolkit', pattern: /^_?h$/ },
  { kind: 'a function that takes the Hapi server', pattern: /^_?server$/ },
  {
    kind: ADAPTER,
    pattern: /^_?(db|database|mongoDb|mongoClient|collection)$/
  }
]

const linter = new Linter()

/**
 * @param {Refusal[]} refusals
 * @param {string} name
 */
const kindOf = (refusals, name) =>
  refusals.find(({ pattern }) => pattern.test(name))?.kind

/** @param {Property} property */
const keyOf = ({ key }) => (key.type === 'Identifier' ? key.name : '')

/**
 * The names a function's parameter goes by, with those of everything it is
 * destructured into.
 *
 * @param {Parameter} parameter
 * @returns {string[]}
 */
const namesOf = (parameter) => {
  if (parameter.type === 'AssignmentPattern') {
    return namesOf(parameter.left)
  }
  if (parameter.type === 'ObjectPattern') {
    return parameter.properties.flatMap((property) =>
      property.type === 'Property'
        ? [...new Set([keyOf(property), ...namesOf(property.value)])]
        : namesOf(property)
    )
  }
  if (parameter.type === 'ArrayPattern') {
    return parameter.elements.flatMap((element) =>
      element ? namesOf(element) : []
    )
  }
  if (parameter.type === 'RestElement') {
    return namesOf(parameter.argument)
  }
  return parameter.type === 'Identifier' ? [parameter.name] : []
}

/** @param {Property | undefined} property */
const holdsFunction = (property) =>
  property !== undefined &&
  ['FunctionExpression', 'ArrowFunctionExpression', 'Identifier'].includes(
    property.value.type
  )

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
      /** @param {ImportingNode} node */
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

      /** @param {FunctionNode} node */
      const refuseParameters = ({ params }) => {
        for (const parameter of params) {
          for (const name of namesOf(parameter)) {
            const kind = kindOf(REFUSED_PARAMETERS, name)
            if (kind) {
              context.report({
                node: parameter,
                message: `${kind}, by its parameter ${name}`
              })
            }
          }
        }
      }

      return {
        ImportDeclaration: follow,
        ExportNamedDeclaration: follow,
        ExportAllDeclaration: follow,
        ImportExpression: follow,
        FunctionDeclaration: refuseParameters,
        FunctionExpression: refuseParameters,
        ArrowFunctionExpression: refuseParameters,
        'CallExpression[callee.name="fetch"]': (
          /** @type {Rule.Node} */ node
        ) => context.report({ node, message: `${ADAPTER}, by calling fetch` }),
        ObjectExpression: (node) => {
          const properties = new Map(
            node.properties.flatMap((property) =>
              property.type === 'Property' ? [[keyOf(property), property]] : []
            )
          )
          if (holdsFunction(properties.get('register'))) {
            context.report({ node, message: PLUGIN })
          }
          if (
            properties.has('method') &&
            properties.has('path') &&
            (properties.has('handler') || properties.has('options'))
          ) {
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

    const kindOfFile = kindOf(REFUSED_FILES, file)
    if (kindOfFile) {
      refuse(kindOfFile)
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
      const kindOfPackage = ALLOWED_HAPI_PACKAGES.has(specifier)
        ? undefined
        : kindOf(REFUSED_PACKAGES, specifier)
      if (kindOfPackage) {
        refuse(`${kindOfPackage}, by loading ${specifier}`)
      }

      const target = resolveFile(specifier, file)
      if (target !== null && !seen.has(target)) {
        seen.add(target)
        visit(target, chain)
      }
    }
  }

  visit(entry, [])
  return reached
}
