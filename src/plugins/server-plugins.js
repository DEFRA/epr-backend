import Inert from '@hapi/inert'
import Jwt from '@hapi/jwt'
import Vision from '@hapi/vision'
import HapiSwagger from 'hapi-swagger'

import { secureContext } from '@defra/hapi-secure-context'

import { requestLogger } from '#common/helpers/logging/request-logger.js'
import { pulse } from '#common/helpers/pulse.js'
import { requestTracing } from '#common/helpers/request-tracing.js'
import { incompleteLoadsRoutesPlugin } from '#incomplete-loads/plugin.js'
import { marketInsightsRoutesPlugin } from '#market-insights/plugin.js'
import { securitySchemes } from '#openapi/index.js'
import { openapiRoutesPlugin } from '#openapi/plugin.js'
import { organisationsRoutesPlugin } from '#organisations/plugin.js'
import { overseasSiteMatchDecisionsRoutesPlugin } from '#overseas-site-match-decisions/plugin.js'
import { authFailureLogger } from '#plugins/auth-failure-logger.js'
import { authPlugin } from '#plugins/auth/auth-plugin.js'
import { basicAuthPlugin } from '#plugins/auth/basic-auth-plugin.js'
import { externalApiAuthPlugin } from '#plugins/auth/external-api-auth-plugin.js'
import { uploadCallbackAuthPlugin } from '#plugins/auth/upload-callback-auth-plugin.js'
import { boomErrorLogger } from '#plugins/boom-error-logger.js'
import { cacheControl } from '#plugins/cache-control.js'
import { externalApiErrorFormatter } from '#plugins/external-api-error-formatter.js'
import { overseasSitesRoutesPlugin } from '#overseas-sites/plugin.js'
import { router } from '#plugins/router.js'
import { publicRegisterRoutesPlugin } from '#public-register/plugin.js'
import { reportsRoutesPlugin } from '#reports/plugin.js'
import {
  applyRoutesPlugin,
  formsSubmissionDataRoutesPlugin
} from '#forms-submission-data/plugin.js'
import { packagingRecyclingNotesRoutesPlugin } from '#packaging-recycling-notes/plugin.js'
import { organisationReadModelDevRoutesPlugin } from '#organisation-read-model/plugin.js'
import { registrationAccreditationAdminRoutesPlugin } from '#registration-accreditation-admin/plugin.js'
import { systemLogsRoutesPlugin } from '#system-logs/plugin.js'
import { wasteBalancesRoutesPlugin } from '#waste-balances/plugin.js'
import { wasteRecordsExport } from '#waste-records-export/plugin.js'

function getSwaggerPlugins() {
  return [
    Inert,
    Vision,
    {
      plugin: HapiSwagger,
      options: {
        OAS: 'v3.0',
        info: {
          title: 'pEPR backend API',
          version: '1'
        },
        documentationPath: '/swagger',
        grouping: 'tags',
        sortPaths: 'path-method',
        tags: [{ name: 'admin', description: 'Admin UI endpoints' }],
        securityDefinitions: securitySchemes,
        security: [{ Bearer: [] }]
      }
    }
  ]
}

/**
 * The modules' route plugins, which every server but the legacy one registers.
 *
 * @param {ReturnType<typeof import('#root/config.js').getConfig>} config
 */
export const moduleRoutePlugins = (config) => {
  const devEndpoints = config.get('featureFlags.devEndpoints')

  return [
    {
      plugin: formsSubmissionDataRoutesPlugin,
      options: { devEndpoints }
    },
    {
      plugin: organisationsRoutesPlugin,
      options: { devEndpoints }
    },
    {
      plugin: organisationReadModelDevRoutesPlugin,
      options: { devEndpoints }
    },
    incompleteLoadsRoutesPlugin,
    marketInsightsRoutesPlugin,
    openapiRoutesPlugin,
    {
      plugin: overseasSiteMatchDecisionsRoutesPlugin,
      options: { regAccredApi: config.get('regAccredApi') }
    },
    {
      plugin: overseasSitesRoutesPlugin,
      options: {
        orsBucket: config.get('cdpUploader.orsBucket'),
        regAccredApi: config.get('regAccredApi')
      }
    },
    publicRegisterRoutesPlugin,
    registrationAccreditationAdminRoutesPlugin,
    reportsRoutesPlugin,
    {
      plugin: packagingRecyclingNotesRoutesPlugin,
      options: {
        adminCancellation: config.get('featureFlags.prnAdminCancellation'),
        decemberWaste: config.get('decemberWaste')
      }
    },
    systemLogsRoutesPlugin,
    {
      plugin: wasteBalancesRoutesPlugin,
      options: { decemberWaste: config.get('decemberWaste') }
    },
    wasteRecordsExport
  ]
}

/**
 * The plugins every server registers, around the infrastructure plugins that
 * differ between production and tests.
 *
 * @param {ReturnType<typeof import('#root/config.js').getConfig>} config
 * @param {any[]} infrastructure - the repository and worker plugins, and the
 *   plugins that depend on repositories, which the legacy apply-routes server
 *   registers none of
 * @param {{ modules?: boolean }} [options] - `modules: false` leaves out the
 *   modules' route plugins, for the legacy apply-routes server
 * @returns {any[]} untyped, because Hapi's typings for `server.register`
 *   accept no array that mixes bare and wrapped plugins
 */
export function serverPlugins(config, infrastructure, { modules = true } = {}) {
  const plugins = [
    requestLogger,
    requestTracing,
    cacheControl,
    secureContext,
    pulse,
    Jwt,
    authPlugin,
    {
      plugin: basicAuthPlugin.plugin,
      options: { config }
    },
    {
      plugin: externalApiAuthPlugin.plugin,
      options: { config }
    },
    uploadCallbackAuthPlugin,
    authFailureLogger,
    boomErrorLogger,
    externalApiErrorFormatter
  ]

  if (config.get('isSwaggerEnabled')) {
    plugins.push(...getSwaggerPlugins())
  }

  return [
    ...plugins,
    ...infrastructure,
    { plugin: router, options: { config } },
    applyRoutesPlugin,
    ...(modules ? moduleRoutePlugins(config) : [])
  ]
}
