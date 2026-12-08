import {
  extractUserDetails,
  recordSystemLog,
  safeAudit
} from '#auditing/helpers.js'

/**
 * @import {SystemLogsRepository} from '#system-logs/index.js'
 * @import {Year} from '#common/helpers/dates/year.js'
 */

/**
 * @param {import('#common/hapi-types.js').HapiRequest & {systemLogsRepository: SystemLogsRepository}} request
 * @param {{year: Year, url: string, generatedAt: string, expiresAt: string}} context
 */
async function auditPublicRegisterGenerate(request, context) {
  const user = extractUserDetails(request)
  const payload = {
    event: {
      category: 'public-register',
      subCategory: 'download',
      action: 'generate'
    },
    context,
    user
  }

  safeAudit(payload)
  await recordSystemLog(request, payload)
}

export { auditPublicRegisterGenerate }
