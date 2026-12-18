#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const IGNORE_FILE = '.redocly.lint-ignore.yaml'
const RULE = /^ {2}([\w-]+):\s*$/
const LOCATION = /^ {4}- /

/**
 * @param {string} source
 * @returns {Record<string, number>} ignored locations per rule
 */
export const countIgnored = (source) =>
  source.split('\n').reduce(
    ({ rule, counts }, line) => {
      const next = line.match(RULE)?.[1] ?? rule
      return {
        rule: next,
        counts:
          rule && LOCATION.test(line)
            ? { ...counts, [rule]: (counts[rule] ?? 0) + 1 }
            : counts
      }
    },
    /** @type {{ rule?: string, counts: Record<string, number> }} */ ({
      counts: {}
    })
  ).counts

/** @param {number} change */
const describeChange = (change) =>
  change === 0
    ? 'no change'
    : `${change > 0 ? 'up' : 'down'} ${Math.abs(change)}`

/** @param {Record<string, number>} counts */
const total = (counts) => Object.values(counts).reduce((a, b) => a + b, 0)

/**
 * @param {Record<string, number>} head
 * @param {Record<string, number>} base
 * @param {string} baseName
 */
export const comment = (head, base, baseName) => {
  const row = (
    /** @type {string} */ label,
    /** @type {number} */ h,
    /** @type {number} */ b
  ) => `| ${label} | ${h} | ${b} | ${describeChange(h - b)} |`
  const rules = [
    ...new Set([...Object.keys(base), ...Object.keys(head)])
  ].sort()
  return [
    '## OpenAPI lint problems still ignored',
    '',
    `Advisory only. Each location in \`${IGNORE_FILE}\` is a known gap in the generated OpenAPI document. Fix the gap, then delete its entries (\`npx redocly lint src/openapi/api-spec.json --generate-ignore-file\` rewrites the file). The aim is zero.`,
    '',
    `| Rule | This pull request | ${baseName} | Change |`,
    '|---|---|---|---|',
    ...rules.map((rule) =>
      row(`\`${rule}\``, head[rule] ?? 0, base[rule] ?? 0)
    ),
    row('**Total**', total(head), total(base)),
    ''
  ].join('\n')
}

/** @param {string} root */
const readIgnored = (root) =>
  existsSync(join(root, IGNORE_FILE))
    ? countIgnored(readFileSync(join(root, IGNORE_FILE), 'utf8'))
    : {}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [head, base, baseName] = process.argv.slice(2)
  if (!baseName) {
    console.error(
      'Usage: openapi-ignore-count.mjs <head dir> <base dir> <base branch>'
    )
    process.exit(1)
  }
  process.stdout.write(comment(readIgnored(head), readIgnored(base), baseName))
}
