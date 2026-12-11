/**
 * @typedef {Record<string, unknown>} Schemas
 */

/**
 * hapi-swagger puts the shapes a union can take under `x-alt-definitions`,
 * beside the usual component schemas.
 *
 * @typedef {{
 *   info: Record<string, unknown>,
 *   paths: Record<string, Record<string, unknown>>,
 *   components: { schemas: Schemas, [key: string]: unknown },
 *   'x-alt-definitions': Schemas,
 *   [key: string]: unknown
 * }} OpenApiDocument
 */

/**
 * @typedef {{ title: string, isFor: (method: string, path: string) => boolean }} Audience
 */

const SCHEMA_REF =
  /"\$ref":"#\/(components\/schemas|x-alt-definitions)\/([^"]+)"/g

/**
 * The schemas `value` refers to, directly or through other schemas, keyed
 * `<collection>/<name>`.
 *
 * @param {unknown} value
 * @param {Record<string, Schemas>} collections
 * @returns {Set<string>}
 */
const schemasReferencedBy = (value, collections) => {
  const found = new Set()
  const pending = [value]

  while (pending.length) {
    const refs = JSON.stringify(pending.pop()).matchAll(SCHEMA_REF)
    for (const [, collection, encodedName] of refs) {
      const name = decodeURIComponent(encodedName)
      const key = `${collection}/${name}`
      if (!found.has(key)) {
        found.add(key)
        pending.push(collections[collection][name])
      }
    }
  }

  return found
}

/**
 * @param {Schemas} schemas
 * @param {string} collection
 * @param {Set<string>} used
 * @returns {Schemas}
 */
const keepUsed = (schemas, collection, used) =>
  Object.fromEntries(
    Object.entries(schemas).filter(([name]) =>
      used.has(`${collection}/${name}`)
    )
  )

/**
 * The operations in `document` that `audience` is for, with only the schemas
 * those operations use.
 *
 * @param {OpenApiDocument} document
 * @param {Audience} audience
 * @returns {OpenApiDocument}
 */
export const documentFor = (document, { title, isFor }) => {
  const paths = Object.fromEntries(
    Object.entries(document.paths)
      .map(([path, operations]) => [
        path,
        Object.fromEntries(
          Object.entries(operations).filter(([method]) => isFor(method, path))
        )
      ])
      .filter(([, operations]) => Object.keys(operations).length)
  )

  const altDefinitions = document['x-alt-definitions']
  const used = schemasReferencedBy(paths, {
    'components/schemas': document.components.schemas,
    'x-alt-definitions': altDefinitions
  })

  return {
    ...document,
    info: { ...document.info, title },
    paths,
    components: {
      ...document.components,
      schemas: keepUsed(document.components.schemas, 'components/schemas', used)
    },
    'x-alt-definitions': keepUsed(altDefinitions, 'x-alt-definitions', used)
  }
}
