import Hapi from '@hapi/hapi'
import Inert from '@hapi/inert'
import Vision from '@hapi/vision'
import HapiSwagger from 'hapi-swagger'
import Joi from 'joi'
import { describe, it, expect } from 'vitest'

import { applyRoutesPlugin } from '#forms-submission-data/plugin.js'
import { packagingRecyclingNotesRoutesPlugin } from '#packaging-recycling-notes/plugin.js'
import { getConfig } from '#root/config.js'
import { wasteBalancesRoutesPlugin } from '#waste-balances/plugin.js'

import { moduleRoutePlugins, serverPlugins } from './server-plugins.js'

/** @import { ServerRoute } from '@hapi/hapi' */

/** @param {boolean} isSwaggerEnabled */
const registersSwagger = (isSwaggerEnabled) =>
  serverPlugins(getConfig({ isSwaggerEnabled }), []).some(
    (entry) => entry.plugin === HapiSwagger
  )

/** @param {any} entry - a bare plugin, or one wrapped with its options */
const pluginOf = (entry) => entry.plugin ?? entry

const MODULE_ROUTE_PLUGINS = moduleRoutePlugins(getConfig()).map(pluginOf)

/** @param {{ modules?: boolean }} [options] */
const registeredModuleRoutes = (options) => {
  const registered = serverPlugins(getConfig(), [], options).map(pluginOf)
  return MODULE_ROUTE_PLUGINS.filter((plugin) => registered.includes(plugin))
}

/** @param {object} [configOverrides] */
const prnRoutesEntry = (configOverrides) =>
  serverPlugins(getConfig(configOverrides), []).find(
    (entry) => entry.plugin === packagingRecyclingNotesRoutesPlugin
  )

describe('serverPlugins', () => {
  it('registers Swagger when the config enables it', () => {
    expect(registersSwagger(true)).toBe(true)
  })

  it('leaves Swagger out when the config disables it', () => {
    expect(registersSwagger(false)).toBe(false)
  })

  it("registers the modules' route plugins", () => {
    expect(MODULE_ROUTE_PLUGINS).not.toHaveLength(0)
    expect(registeredModuleRoutes()).toEqual(MODULE_ROUTE_PLUGINS)
  })

  it("registers the same route plugins whether the modules' dev endpoints are on or off", () => {
    /** @param {boolean} devEndpoints */
    const routePluginsWithDevEndpoints = (devEndpoints) =>
      moduleRoutePlugins(getConfig({ featureFlags: { devEndpoints } })).map(
        pluginOf
      )

    expect(routePluginsWithDevEndpoints(false)).toEqual(
      routePluginsWithDevEndpoints(true)
    )
  })

  it('registers the PRN routes without admin cancellation when its flag is off', () => {
    expect(prnRoutesEntry()?.options.adminCancellation).toBe(false)
  })

  it('registers the PRN routes with admin cancellation when its flag is on', () => {
    expect(
      prnRoutesEntry({ featureFlags: { prnAdminCancellation: true } })?.options
        .adminCancellation
    ).toBe(true)
  })

  it('gives the PRN routes the December Waste window from the config', () => {
    expect(
      prnRoutesEntry({ decemberWaste: { windowStart: '11-15' } })?.options
        .decemberWaste
    ).toEqual({ windowStart: '11-15' })
  })

  it('gives the waste balance routes the December Waste window from the config', () => {
    const entry = serverPlugins(
      getConfig({ decemberWaste: { windowStart: '11-15' } }),
      []
    ).find((candidate) => candidate.plugin === wasteBalancesRoutesPlugin)

    expect(entry?.options.decemberWaste).toEqual({ windowStart: '11-15' })
  })

  it("leaves the modules' route plugins out when asked for none", () => {
    expect(registeredModuleRoutes({ modules: false })).toEqual([])
  })

  it.each([true, false])(
    'registers the apply routes when modules is %s',
    (modules) => {
      expect(serverPlugins(getConfig(), [], { modules })).toContain(
        applyRoutesPlugin
      )
    }
  )
})

describe('the OpenAPI document', () => {
  /** @type {ServerRoute[]} */
  const routesSharingALeadingParameter = [
    'reports',
    'registrations',
    'summary-logs'
  ].map((collection) => ({
    method: 'GET',
    path: `/v1/organisations/{organisationId}/${collection}/{id}`,
    options: {
      tags: ['api'],
      handler: () => 'ok',
      response: {
        schema: Joi.object({ status: Joi.string().valid(collection) })
      }
    }
  }))

  /** @param {ServerRoute[]} routes */
  const documentFor = async (routes) => {
    const swagger = serverPlugins(
      getConfig({ isSwaggerEnabled: true }),
      []
    ).find((entry) => entry.plugin === HapiSwagger)
    const server = Hapi.server()
    await server.register([Inert, Vision, swagger])
    server.route(routes)

    const { payload } = await server.inject('/openapi.json')

    return payload
  }

  it('is the same whichever order the routes are registered in', async () => {
    const registeredInOrder = await documentFor(routesSharingALeadingParameter)
    const registeredInReverse = await documentFor(
      [...routesSharingALeadingParameter].reverse()
    )

    expect(Object.keys(JSON.parse(registeredInOrder).paths)).toHaveLength(3)
    expect(registeredInReverse).toBe(registeredInOrder)
  })
})
