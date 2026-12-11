import Joi from 'joi'

import { startOfDay } from '#common/helpers/date-formatter.js'
import { fetchJson } from '#common/helpers/fetch-json.js'
import { isOneOf } from '#common/helpers/is-one-of.js'
import {
  REG_ACCRED_REQUEST_TIMEOUT_MS,
  regAccredRequestOptions
} from '#common/helpers/reg-accred-api.js'
import { isoDateString } from '#common/validation/iso-date-schema.js'
import { orsIdKey } from '#common/validation/overseas-site-schema.js'
import { tonnageBandSchema } from '#common/validation/tonnage-band-schema.js'
import { ACCREDITATION_STATUSES } from '#organisation-read-model/domain/model.js'

/** @import { CalendarDate } from '#common/helpers/date-formatter.js' */
/** @import { AccreditedOverseasSite } from '#organisation-read-model/domain/model.js' */
/** @import { Year } from '#common/helpers/dates/year.js' */
/** @import { RegAccredApiConfig } from '#common/helpers/reg-accred-api.js' */
/** @import { OrganisationNumber } from '#domain/organisations/numbers.js' */
/** @import { ExternalAccreditation } from '#organisation-read-model/domain/model.js' */
/** @import { OnDrop } from './to-read-model.js' */

/**
 * An accreditation as `GET /v1/accreditations` serves it, once validated.
 *
 * @typedef {{
 *   organisationNumber: number
 *   registrationNumber: string
 *   accreditationNumber: string
 *   accreditationYear: number
 *   statusHistory: { status: AccreditationStatus, recordedAt: Date }[]
 *   statusTimeline: { status: AccreditationStatus, effectiveFromDate: CalendarDate }[]
 *   tonnageBand: ExternalAccreditation['prnIssuance']['tonnageBand']
 *   overseasSites?: unknown[]
 * }} RegAccredAccreditationSummary
 */

/**
 * An overseas site on an exporter's accreditation, as `GET /v1/accreditations`
 * serves it, once validated. Its ORS ID is null until it is given one.
 *
 * @typedef {{
 *   siteId?: number
 *   orsId: string | null
 *   siteName?: unknown
 *   address?: unknown
 *   statusTimeline: { status: OverseasSiteStatus, effectiveFromDate: CalendarDate }[]
 * }} RegAccredServedSite
 */

/**
 * A served site that has its ORS ID, so a summary log row can name it.
 *
 * @typedef {RegAccredServedSite & { orsId: string }} RegAccredOverseasSite
 */

/** @typedef {(typeof OVERSEAS_SITE_STATUSES)[number]} OverseasSiteStatus */

/** @typedef {ExternalAccreditation['status']['current']} AccreditationStatus */

const accreditationStatusSchema = Joi.string().valid(...ACCREDITATION_STATUSES)

const effectiveFromDateSchema = isoDateString().required().messages({
  'string.pattern.base': '{{#label}} must be in YYYY-MM-DD format'
})

/**
 * The fields of a `GET /v1/accreditations` item the read model uses. Reg
 * Accred asks callers to ignore fields they do not know, so other fields are
 * allowed. It also asks them to handle a status or tonnage band they do not
 * know, so one of those fails validation.
 */
const regAccredAccreditationSummarySchema = Joi.object({
  organisationNumber: Joi.number().integer().required(),
  registrationNumber: Joi.string().trim().uppercase().required(),
  accreditationNumber: Joi.string().trim().uppercase().required(),
  accreditationYear: Joi.number()
    .integer()
    .valid(Joi.ref('$year'))
    .required()
    .messages({ 'any.only': '{{#label}} must be {{$year}}' }),
  statusHistory: Joi.array()
    .items(
      Joi.object({
        status: Joi.string(),
        // Reg Accred writes it with no, or fewer than three, fractional
        // digits at times, so any ISO 8601 date-time is accepted.
        recordedAt: Joi.date().iso().required()
      }).unknown(true)
    )
    .required(),
  statusTimeline: Joi.array()
    .items(
      Joi.object({
        status: accreditationStatusSchema.required(),
        effectiveFromDate: effectiveFromDateSchema
      }).unknown(true)
    )
    .min(1)
    .required(),
  tonnageBand: tonnageBandSchema.required(),
  // Each site is validated on its own, so a site the read model cannot
  // represent drops only that site, not its accreditation.
  overseasSites: Joi.array()
}).unknown(true)

/**
 * The statuses Reg Accred gives an overseas site on an accreditation.
 */
const OVERSEAS_SITE_STATUSES = /** @type {const} */ ([
  'approved',
  'suspended',
  'cancelled',
  'withdrawn'
])

/**
 * The fields of an accreditation's overseas site the read model needs to
 * credit it. Reg Accred serves a null ORS ID for a site that has not been
 * given one yet. Its name and country are taken as served, so are not
 * validated here.
 */
const regAccredOverseasSiteSchema = Joi.object({
  siteId: Joi.number().integer(),
  orsId: orsIdKey.allow(null).required(),
  statusTimeline: Joi.array()
    .items(
      Joi.object({
        status: Joi.string()
          .valid(...OVERSEAS_SITE_STATUSES)
          .required(),
        effectiveFromDate: effectiveFromDateSchema
      }).unknown(true)
    )
    .min(1)
    .required()
}).unknown(true)

/**
 * The changes in a served status history to a status the read model knows.
 *
 * @param {{ status?: string, recordedAt: Date }[]} statusHistory
 * @returns {RegAccredAccreditationSummary['statusHistory']}
 */
const knownChanges = (statusHistory) =>
  statusHistory.flatMap(({ status, recordedAt }) =>
    isOneOf(ACCREDITATION_STATUSES, status) ? [{ status, recordedAt }] : []
  )

/**
 * The item with its numbers trimmed and upper-cased and only the changes to
 * a status the read model knows kept in its status history, or `null`,
 * reported through `onDrop`, when the read model cannot represent it, it has
 * no such change, or it is not for the year asked for.
 *
 * @param {unknown} item
 * @param {Year} year
 * @param {OnDrop} onDrop
 * @returns {RegAccredAccreditationSummary | null}
 */
const toValidSummary = (item, year, onDrop) => {
  /** @param {string} reason */
  const drop = (reason) => {
    const { accreditationNumber = 'with no number' } =
      /** @type {{ accreditationNumber?: unknown }} */ (item ?? {})
    onDrop(
      `Reg Accred accreditation ${accreditationNumber} is invalid: ${reason}`
    )
    return null
  }
  const { value, error } = regAccredAccreditationSummarySchema.validate(item, {
    context: { year }
  })
  if (error) {
    return drop(error.message)
  }
  const statusHistory = knownChanges(value.statusHistory)
  return statusHistory.length === 0
    ? drop('"statusHistory" has no status the read model knows')
    : { ...value, statusHistory }
}

/**
 * Reg Accred's status timeline in the read model's shape, oldest first, each
 * status taking effect at the start of the day it is effective from.
 *
 * @param {RegAccredAccreditationSummary['statusTimeline']} statusTimeline
 * @returns {ExternalAccreditation['status']['timeline']}
 */
const toTimeline = (statusTimeline) =>
  statusTimeline
    .map(({ status, effectiveFromDate }) => ({
      status,
      at: startOfDay(effectiveFromDate).toISOString()
    }))
    .toSorted((one, other) => one.at.localeCompare(other.at))

/**
 * The status in effect at `now`, or
 * - the first entry when now is before the start of the timeline
 * - the last entry when now is after the end of the timeline
 *
 * @param {ExternalAccreditation['status']['timeline']} timeline - oldest first, never empty
 * @param {Date} now
 * @returns {AccreditationStatus}
 */
const statusAt = (timeline, now) =>
  (timeline.findLast(({ at }) => new Date(at) <= now) ?? timeline[0]).status

/**
 * When Reg Accred last recorded a change to the status. Its history is in no
 * particular order, so this is the latest of them.
 *
 * @param {RegAccredAccreditationSummary['statusHistory']} statusHistory - never empty
 * @returns {string}
 */
const lastRecordedAt = (statusHistory) =>
  new Date(
    Math.max(...statusHistory.map(({ recordedAt }) => recordedAt.getTime()))
  ).toISOString()

/**
 * A served value as text, or nothing where it is not a non-empty string.
 *
 * @param {unknown} value
 * @returns {string | undefined}
 */
const servedText = (value) =>
  typeof value === 'string' && value !== '' ? value : undefined

/**
 * The country of a served address, if it has one.
 *
 * @param {unknown} address
 * @returns {string | undefined}
 */
const servedCountry = (address) =>
  typeof address === 'object' && address !== null && 'country' in address
    ? servedText(address.country)
    : undefined

/**
 * The site by the name and country Reg Accred serves for it, if any, approved
 * from the first day of its first approved period, or pending when it has
 * none. Any status after that first approval is ignored.
 *
 * @param {RegAccredOverseasSite} site
 * @returns {AccreditedOverseasSite}
 */
const toAccreditedOverseasSite = ({ siteName, address, statusTimeline }) => {
  const [firstApproved] = statusTimeline
    .filter(({ status }) => status === 'approved')
    .map(({ effectiveFromDate }) => effectiveFromDate)
    .toSorted((one, other) => one.localeCompare(other))
  const name = servedText(siteName)
  const country = servedCountry(address)
  const named = {
    ...(name && { name }),
    ...(country && { country })
  }
  return firstApproved
    ? { ...named, status: 'approved', approvedOn: firstApproved }
    : { ...named, status: 'pending' }
}

/**
 * The accreditation's overseas sites keyed by ORS ID. A summary log row names
 * its site by ORS ID, so a site with none yet is left out. A site the read
 * model cannot represent is dropped and reported through `onDrop`. Of the
 * sites sharing an ORS ID, only the last is kept, and the ORS ID is reported
 * through `onDrop` too.
 *
 * @param {string} accreditationNumber
 * @param {unknown[]} served
 * @param {OnDrop} onDrop
 * @returns {Record<string, AccreditedOverseasSite>}
 */
const toAccreditedOverseasSites = (accreditationNumber, served, onDrop) => {
  const sites = served.flatMap((item) => {
    const { value, error } = regAccredOverseasSiteSchema.validate(item)
    if (error) {
      const { siteId } = /** @type {{ siteId?: unknown }} */ (item ?? {})
      const named = siteId === undefined ? 'with no id' : JSON.stringify(siteId)
      onDrop(
        `Reg Accred accreditation ${accreditationNumber} overseas site ${named} is invalid: ${error.message}`
      )
      return []
    }
    const site = /** @type {RegAccredServedSite} */ (value)
    return site.orsId === null
      ? []
      : [/** @type {RegAccredOverseasSite} */ (site)]
  })
  const lastByOrsId = new Map(sites.map((site) => [site.orsId, site]))
  for (const orsId of lastByOrsId.keys()) {
    if (sites.filter((site) => site.orsId === orsId).length > 1) {
      onDrop(
        `Reg Accred accreditation ${accreditationNumber} ORS ID ${orsId} is shared by more than one overseas site, so only the last is kept`
      )
    }
  }
  return Object.fromEntries(
    [...lastByOrsId].map(([orsId, site]) => [
      orsId,
      toAccreditedOverseasSite(site)
    ])
  )
}

/**
 * @param {RegAccredAccreditationSummary} summary
 * @param {Date} now - when its current status is taken
 * @param {OnDrop} onDrop
 * @returns {ExternalAccreditation}
 */
const toExternalAccreditation = (summary, now, onDrop) => {
  const timeline = toTimeline(summary.statusTimeline)
  return /** @type {ExternalAccreditation} */ (
    /** @type {unknown} */ ({
      organisationNumber: String(summary.organisationNumber),
      registrationNumber: summary.registrationNumber,
      year: /** @type {Year} */ (summary.accreditationYear),
      accreditationNumber: summary.accreditationNumber,
      prnIssuance: { tonnageBand: summary.tonnageBand },
      status: {
        current: statusAt(timeline, now),
        lastUpdatedAt: lastRecordedAt(summary.statusHistory),
        timeline
      },
      ...(summary.overseasSites && {
        overseasSites: toAccreditedOverseasSites(
          summary.accreditationNumber,
          summary.overseasSites,
          onDrop
        )
      })
    })
  )
}

/**
 * A page of `GET /v1/accreditations`, its items not yet validated.
 *
 * @typedef {{
 *   pageNumber: number
 *   limit: number
 *   totalItems: number
 *   items: unknown[]
 * }} RegAccredAccreditationsPage
 */

/**
 * Every accreditation for `year` Reg Accred holds that matches `filter`,
 * asking for one page of `config.accreditationsPageSize` after another until
 * it has `totalItems` of them. Reg
 * Accred orders them by accreditation number, so the pages do not overlap.
 *
 * @param {RegAccredApiConfig} config
 * @param {number} timeoutMs - how long each page request may take
 * @param {Year} year
 * @param {Record<string, string>} [filter]
 * @returns {Promise<unknown[]>}
 */
const fetchEveryAccreditation = async (config, timeoutMs, year, filter) => {
  /** @type {unknown[]} */
  const accreditations = []
  for (let pageNumber = 1; ; pageNumber++) {
    const query = new URLSearchParams({
      year: String(year),
      ...filter,
      pageNumber: String(pageNumber),
      limit: String(config.accreditationsPageSize)
    })
    const { items, totalItems } = /** @type {RegAccredAccreditationsPage} */ (
      await fetchJson(
        `${config.baseUrl}/v1/accreditations?${query}`,
        regAccredRequestOptions(config, timeoutMs)
      )
    )
    accreditations.push(...items)
    // An empty page ends the search even short of `totalItems`, in case
    // accreditations are withdrawn while it pages.
    if (items.length === 0 || accreditations.length >= totalItems) {
      return accreditations
    }
  }
}

/**
 * Loads the year's accreditations from Reg Accred, every page of them: the
 * given organisation's, or every organisation's when none is given, each with
 * the overseas sites Reg Accred holds on it, or none where it serves none. An accreditation
 * or site the read model cannot represent, such as one with a status it does
 * not know, is dropped and reported through `onDrop`. A page request that
 * takes longer than `timeoutMs` fails the load.
 *
 * @param {RegAccredApiConfig} config
 * @param {{ onDrop: OnDrop, timeoutMs?: number }} options
 * @returns {(year: Year, organisationNumber?: OrganisationNumber) => Promise<ExternalAccreditation[]>}
 */
export const createRegAccredAccreditationsLoader =
  (config, { onDrop, timeoutMs = REG_ACCRED_REQUEST_TIMEOUT_MS }) =>
  async (year, organisationNumber) => {
    const accreditations = await fetchEveryAccreditation(
      config,
      timeoutMs,
      year,
      organisationNumber && { organisationNumber }
    )
    const now = new Date()
    return accreditations
      .map((item) => toValidSummary(item, year, onDrop))
      .filter((summary) => summary !== null)
      .map((summary) => toExternalAccreditation(summary, now, onDrop))
  }
