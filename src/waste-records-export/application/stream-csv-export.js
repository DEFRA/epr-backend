import { writeToString } from '@fast-csv/format'
import { Readable } from 'node:stream'

import { LOGGING_EVENT_CATEGORIES } from '#common/enums/index.js'
import { TEST_ORGANISATION_NUMBERS } from '#common/helpers/parse-test-organisations.js'
import { toRegistrationNumber } from '#domain/organisations/numbers.js'
import {
  findSchemaByWasteRecordType,
  tableSchemasOf
} from '#domain/summary-logs/table-schemas/index.js'
import { coerceRowData } from '#domain/summary-logs/table-schemas/validation-pipeline.js'
import { HELD_ACCREDITATION_STATUSES } from '#organisation-read-model/index.js'
import { orsDetailsOf } from '#reports/domain/ors-details.js'
import { ledgerKey } from '#waste-balances/repository/ledger-schema.js'
import {
  indexByLedger,
  ledgerClassificationContextOf
} from '#waste-balances/application/read-model-accreditations.js'
import { reclassifyWasteRecordState } from '#waste-records/application/reclassify-waste-record-states.js'
import {
  TEMPLATE_DATA_FIELD_COLUMNS,
  buildHeaderRow,
  buildDataRow,
  undeclaredDataKeys
} from '../domain/csv-columns.js'
import { loadSummaryLogMap } from './load-summary-log-map.js'

/** @import {TypedLogger} from '#common/hapi-types.js' */
/** @import {AccreditationNumber, OrganisationNumber, RegistrationNumber} from '#domain/organisations/numbers.js' */
/** @import { Organisation, OrganisationReadRepository, Registration } from '#organisation-read-model/index.js' */
/** @import {SummaryLogRowState} from '#waste-records/repository/schema.js' */
/** @import {WasteRecordState} from '#waste-records/application/read-summary-log-row-states.js' */
/** @import {SummaryLogRowStatesRepository} from '#waste-records/repository/port.js' */
/** @import {WasteBalanceLedgerRepository, LatestSubmittedSummaryLogPerLedger} from '#waste-balances/repository/ledger-port.js' */
/** @import {SummaryLogsRepository} from '#repositories/summary-logs/port.js' */
/** @import {WasteBalanceLedgerId} from '#waste-balances/repository/ledger-schema.js' */
/** @import {ReclassificationContext} from '#waste-records/application/reclassify-waste-record-states.js' */
/** @import {Year} from '#common/helpers/dates/year.js' */
/** @import {LedgerAccreditation} from '#waste-balances/application/read-model-accreditations.js' */

/**
 * @typedef {Object} StreamCsvExportDeps
 * @property {Pick<OrganisationReadRepository, 'findAll'>} organisationReadRepository
 * @property {Pick<SummaryLogRowStatesRepository, 'findWasteRecordStatesForSummaryLog'>} summaryLogRowStatesRepository
 * @property {Pick<WasteBalanceLedgerRepository, 'findLatestSubmittedSummaryLogPerLedger'>} ledgerRepository
 * @property {Pick<SummaryLogsRepository, 'findAll'>} summaryLogsRepository
 * @property {Year} year - The year whose ledger partitions are exported.
 * @property {Organisation} [organisation] - When set, export only this organisation.
 * @property {RegistrationNumber} [registrationNumber] - When set (with organisation), export only this registration.
 * @property {TypedLogger} logger
 */

/**
 * Natural order ('9' before '10') that still works for non-numeric rowIds.
 * Built once: `localeCompare` with options builds a collator per call.
 */
const naturalOrder = new Intl.Collator(undefined, { numeric: true }).compare

/**
 * @param {Pick<SummaryLogRowState, 'wasteRecordType' | 'rowId'>} a
 * @param {Pick<SummaryLogRowState, 'wasteRecordType' | 'rowId'>} b
 * @returns {number}
 */
export const sortRowStates = (a, b) =>
  a.wasteRecordType.localeCompare(b.wasteRecordType) ||
  naturalOrder(String(a.rowId), String(b.rowId))

/**
 * Surface a row state's stored data in the schema's canonical types — the same
 * read-time coercion the rest of the system applies. A column that arrives
 * mixed-typed from ExcelJS (a number in one submission, a numeric-string in
 * another) is stored as submitted, so coercing on read is what makes the
 * exported column hold a single type across rows. `processingType`, held as a
 * top-level field on the row state, is merged back onto the data both to select
 * the schema and to fill its metadata column. The schema is the template of the
 * row's partition year.
 *
 * @param {Pick<SummaryLogRowState, 'data' | 'processingType' | 'wasteRecordType'>} rowState
 * @param {Year} year
 * @returns {Record<string, any>}
 */
export const coerceForExport = (
  { data, processingType, wasteRecordType },
  year
) => {
  const withProcessingType = { ...data, processingType }
  const schema = findSchemaByWasteRecordType(
    wasteRecordType,
    tableSchemasOf(year, processingType)
  )?.schema
  return schema
    ? coerceRowData(withProcessingType, schema).data
    : withProcessingType
}

/**
 * Encode a single row of cells into a CSV-formatted line with trailing newline.
 *
 * fast-csv's default selective quoting applies: numbers serialise bare so they
 * stay numeric, while text containing the delimiter, a quote, or a newline is
 * still quoted.
 *
 * @param {ReadonlyArray<string | number>} cells
 * @returns {Promise<string>}
 */
export const encodeRow = async (cells) => {
  const line = await writeToString([[...cells]], { headers: false })
  return `${line}\n`
}

/**
 * Deterministic partition order within a registration: registered-only
 * (null accreditation) first, then accreditation numbers ascending.
 *
 * @param {LatestSubmittedSummaryLogPerLedger} a
 * @param {LatestSubmittedSummaryLogPerLedger} b
 */
const sortEntriesByAccreditationNumber = (a, b) =>
  String(a.ledgerId.accreditationNumber ?? '').localeCompare(
    String(b.ledgerId.accreditationNumber ?? '')
  )

/**
 * The export answers a question about the present, so it discards the reading
 * stamped at submission and recomputes against the accreditation and overseas
 * sites as they stand at export time.
 *
 * @param {WasteRecordState} rowState
 * @param {Year} year - the partition's year
 * @param {ReclassificationContext} context
 * @returns {WasteRecordState['classification']}
 */
const recomputedClassification = (rowState, year, context) =>
  reclassifyWasteRecordState(rowState, year, context).classification

/** @type {ReclassificationContext} */
const notAccredited = (tableSchemas) => ({
  tableSchemas,
  accreditation: null,
  overseasSites: {}
})

/**
 * The partition's own accreditation, held (approved or suspended) as of export
 * time — not the registration's current link. Rows submitted under a
 * since-cancelled accreditation or a registered-only period render as not
 * accredited but are still exported.
 *
 * @param {LedgerAccreditation | undefined} ledgerAccreditation - the partition's accreditation, if the read model serves it
 * @returns {{ accreditationNumber: AccreditationNumber | null, context: ReclassificationContext }}
 */
const heldAccreditation = (ledgerAccreditation) => {
  if (
    !ledgerAccreditation ||
    !HELD_ACCREDITATION_STATUSES.has(
      ledgerAccreditation.accreditation.status.current
    )
  ) {
    return { accreditationNumber: null, context: notAccredited }
  }
  return {
    accreditationNumber: ledgerAccreditation.accreditation.accreditationNumber,
    context: ledgerClassificationContextOf(ledgerAccreditation)
  }
}

/**
 * The overseas sites the partition's rows are named from: those of the
 * partition's accreditation whether it is held or not, since a site's name and
 * country do not depend on its accreditation's status, or the registration's
 * where the partition has no accreditation.
 *
 * @param {Registration} registration
 * @param {LedgerAccreditation | undefined} ledgerAccreditation
 */
const overseasSitesNamedFor = (registration, ledgerAccreditation) =>
  orsDetailsOf({
    registration,
    accreditation: ledgerAccreditation?.accreditation ?? null
  })

/**
 * Yield one CSV row per row state of a single ledger partition, ordered by
 * `(wasteRecordType, rowId)`.
 *
 * @param {Object} input
 * @param {Organisation} input.org
 * @param {RegistrationNumber} input.registrationNumber
 * @param {Registration} input.registration
 * @param {Map<string, LedgerAccreditation>} input.ledgerIndex
 * @param {WasteBalanceLedgerId} input.ledgerId
 * @param {WasteRecordState[]} input.rowStates
 * @param {{ submittedAt: string } | null} input.summaryLogEntry
 * @param {string[]} input.dataFieldColumns
 * @param {LeftOutKeys} input.leftOutKeys
 * @returns {AsyncGenerator<string>}
 */
async function* streamPartitionRows({
  org,
  registrationNumber,
  registration,
  ledgerIndex,
  ledgerId,
  rowStates,
  summaryLogEntry,
  dataFieldColumns,
  leftOutKeys
}) {
  const ledgerAccreditation = ledgerIndex.get(ledgerKey(ledgerId))
  const { accreditationNumber, context } =
    heldAccreditation(ledgerAccreditation)
  const orsDetailsMap = overseasSitesNamedFor(registration, ledgerAccreditation)

  for (const rowState of [...rowStates].sort(sortRowStates)) {
    recordLeftOutKeys(leftOutKeys, rowState.data, registrationNumber)
    yield await encodeRow(
      buildDataRow({
        org,
        registrationNumber,
        registration,
        orsDetailsMap,
        accreditationNumber,
        data: coerceForExport(rowState, ledgerId.year),
        wasteRecordType: rowState.wasteRecordType,
        rowId: rowState.rowId,
        classification: recomputedClassification(
          rowState,
          ledgerId.year,
          context
        ),
        summaryLogEntry,
        dataFieldColumns
      })
    )
  }
}

/**
 * @typedef {Object} RegistrationRowsContext
 * @property {Organisation} org
 * @property {RegistrationNumber} registrationNumber
 * @property {Registration} registration
 * @property {Map<string, LedgerAccreditation>} ledgerIndex
 * @property {Map<string, { submittedAt: string }>} summaryLogMap
 * @property {string[]} dataFieldColumns
 * @property {LeftOutKeys} leftOutKeys
 */

/**
 * The registration's rows as of now: the membership of the latest submitted
 * summary log of every ledger partition it has written to, each partition's
 * rows fetched in turn.
 *
 * @param {RegistrationRowsContext & {
 *   entries: LatestSubmittedSummaryLogPerLedger[],
 *   summaryLogRowStatesRepository: Pick<SummaryLogRowStatesRepository, 'findWasteRecordStatesForSummaryLog'>
 * }} input
 * @returns {AsyncGenerator<string>}
 */
async function* streamLatestSubmissionRows({
  entries,
  summaryLogRowStatesRepository,
  summaryLogMap,
  ...context
}) {
  for (const { ledgerId, summaryLogId } of [...entries].sort(
    sortEntriesByAccreditationNumber
  )) {
    yield* streamPartitionRows({
      ...context,
      ledgerId,
      rowStates:
        await summaryLogRowStatesRepository.findWasteRecordStatesForSummaryLog(
          ledgerId,
          summaryLogId
        ),
      summaryLogEntry: summaryLogMap.get(summaryLogId) ?? null
    })
  }
}

/**
 * Yield one CSV row per row state of a single (org, registration) pair — each
 * ledger partition's latest submission. A partition is one accreditation the
 * registration has been linked to, plus a null-accreditation partition for
 * registered-only periods (PAE-1773); its submission timestamp is the
 * "Submitted At" column shared by its rows. A registration with no submitted
 * summary log contributes no rows.
 *
 * @param {Object} input
 * @param {Organisation} input.org
 * @param {RegistrationNumber} input.registrationNumber
 * @param {Registration} input.registration
 * @param {Map<string, LedgerAccreditation>} input.ledgerIndex
 * @param {LatestSubmittedSummaryLogPerLedger[]} input.entries - The registration's per-partition latest submissions.
 * @param {string[]} input.dataFieldColumns
 * @param {LeftOutKeys} input.leftOutKeys
 * @param {Pick<SummaryLogRowStatesRepository, 'findWasteRecordStatesForSummaryLog'>} input.summaryLogRowStatesRepository
 * @param {Pick<SummaryLogsRepository, 'findAll'>} input.summaryLogsRepository
 * @returns {AsyncGenerator<string>}
 */
async function* streamRegistrationRows({
  org,
  registrationNumber,
  registration,
  ledgerIndex,
  entries,
  dataFieldColumns,
  leftOutKeys,
  summaryLogRowStatesRepository,
  summaryLogsRepository
}) {
  if (entries.length === 0) {
    return
  }

  yield* streamLatestSubmissionRows({
    org,
    registrationNumber,
    registration,
    ledgerIndex,
    dataFieldColumns,
    leftOutKeys,
    summaryLogMap: await loadSummaryLogMap(summaryLogsRepository, org, {
      registrationNumber
    }),
    entries,
    summaryLogRowStatesRepository
  })
}

/**
 * The organisation's registrations by number, ascending, narrowed to one when
 * `only` is given.
 *
 * @param {Organisation} org
 * @param {RegistrationNumber} [only]
 * @returns {[RegistrationNumber, Registration][]}
 */
const registrationsInOrder = (org, only) =>
  Object.entries(org.registrations)
    .map(
      ([number, registration]) =>
        /** @type {[RegistrationNumber, Registration]} */ ([
          toRegistrationNumber(number),
          registration
        ])
    )
    .filter(([number]) => !only || number === only)
    .sort(([a], [b]) => a.localeCompare(b))

/**
 * Yields CSV-encoded lines (header first, then one per row state).
 * Hard-fails on any iterator error — caller must close the response stream.
 *
 * Only the year's ledger partitions are exported. The header row is every
 * template's columns, so it is sent before any query; a key no template
 * declares is not exported, and is logged once when the export ends. Each
 * registration's ledger partitions are
 * resolved from a single cross-ledger query
 * (`findLatestSubmittedSummaryLogPerLedger`) narrowed to the year — a ledger
 * belongs to one year, so its latest submission is that year's — then rows
 * are streamed one partition at a time — memory is bounded by the largest
 * single partition's row count, not the total across the system.
 *
 * @param {StreamCsvExportDeps} deps
 * @returns {AsyncGenerator<string>}
 */
export async function* streamCsvExport(deps) {
  const {
    organisationReadRepository,
    summaryLogRowStatesRepository,
    ledgerRepository,
    summaryLogsRepository,
    year,
    organisation,
    registrationNumber: onlyRegistration,
    logger
  } = deps

  const dataFieldColumns = TEMPLATE_DATA_FIELD_COLUMNS
  yield await encodeRow(buildHeaderRow(dataFieldColumns))

  /** @type {LeftOutKeys} */
  const leftOutKeys = new Map()
  try {
    const entriesByRegistration = groupByRegistration(
      (await ledgerRepository.findLatestSubmittedSummaryLogPerLedger()).filter(
        ({ ledgerId }) => ledgerId.year === year
      )
    )

    const orgsSorted = organisation
      ? [organisation]
      : await findExportableOrgs(organisationReadRepository)
    // Test organisations are already left out of a full export.
    const ledgerIndex = indexByLedger(orgsSorted, {
      includeTestOrganisations: true
    })
    for (const org of orgsSorted) {
      for (const [registrationNumber, registration] of registrationsInOrder(
        org,
        onlyRegistration
      )) {
        yield* streamRegistrationRows({
          org,
          registrationNumber,
          registration,
          ledgerIndex,
          entries:
            entriesByRegistration.get(
              registrationKey(org.organisationNumber, registrationNumber)
            ) ?? [],
          dataFieldColumns,
          leftOutKeys,
          summaryLogRowStatesRepository,
          summaryLogsRepository
        })
      }
    }
  } finally {
    warnOfLeftOutKeys(logger, year, leftOutKeys)
  }
}

/**
 * @typedef {Map<string, Set<RegistrationNumber>>} LeftOutKeys - Each data key
 *   no template declares, with the registrations whose exported rows carry it.
 */

/**
 * @param {LeftOutKeys} leftOutKeys
 * @param {Record<string, unknown>} data
 * @param {RegistrationNumber} registrationNumber
 */
const recordLeftOutKeys = (leftOutKeys, data, registrationNumber) => {
  for (const key of undeclaredDataKeys(data)) {
    leftOutKeys.set(
      key,
      (leftOutKeys.get(key) ?? new Set()).add(registrationNumber)
    )
  }
}

/**
 * @param {TypedLogger} logger
 * @param {Year} year
 * @param {LeftOutKeys} leftOutKeys
 */
const warnOfLeftOutKeys = (logger, year, leftOutKeys) => {
  if (leftOutKeys.size === 0) {
    return
  }
  const described = [...leftOutKeys]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, registrations]) => `${key} (${[...registrations].join(', ')})`)
    .join('; ')
  logger.warn({
    message: `Waste records export for ${year} left out data keys no template declares: ${described}`,
    event: {
      category: LOGGING_EVENT_CATEGORIES.SERVER,
      action: 'waste_records_export_undeclared_columns'
    }
  })
}

/**
 * @param {OrganisationNumber} organisationNumber
 * @param {RegistrationNumber} registrationNumber
 * @returns {string}
 */
const registrationKey = (organisationNumber, registrationNumber) =>
  `${organisationNumber}::${registrationNumber}`

/**
 * Group the per-partition latest-submission entries by owning
 * (organisation, registration) pair, so the per-registration streaming loop
 * can pick up every ledger partition a registration has written to.
 *
 * @param {LatestSubmittedSummaryLogPerLedger[]} entries
 * @returns {Map<string, LatestSubmittedSummaryLogPerLedger[]>}
 */
const groupByRegistration = (entries) => {
  /** @type {Map<string, LatestSubmittedSummaryLogPerLedger[]>} */
  const grouped = new Map()
  for (const entry of entries) {
    const key = registrationKey(
      entry.ledgerId.organisationNumber,
      entry.ledgerId.registrationNumber
    )
    const list = grouped.get(key)
    if (list) {
      list.push(entry)
    } else {
      grouped.set(key, [entry])
    }
  }
  return grouped
}

/**
 * Every non-test organisation, by organisation number.
 *
 * @param {Pick<OrganisationReadRepository, 'findAll'>} organisationReadRepository
 * @returns {Promise<Organisation[]>}
 */
async function findExportableOrgs(organisationReadRepository) {
  const orgs = await organisationReadRepository.findAll()
  return orgs
    .filter(
      ({ organisationNumber }) =>
        !TEST_ORGANISATION_NUMBERS.has(organisationNumber)
    )
    .sort((a, b) => a.organisationNumber.localeCompare(b.organisationNumber))
}

/**
 * Convenience: turn the generator into a Node Readable stream so a Hapi
 * route handler can return it directly.
 *
 * Using `objectMode: false` ensures Hapi treats each yielded string as
 * an HTTP body chunk (rather than as a JavaScript value), which is what
 * `Readable.from` would default to.
 *
 * @param {StreamCsvExportDeps} deps
 * @returns {Readable}
 */
export const streamCsvExportToReadable = (deps) =>
  Readable.from(streamCsvExport(deps), { objectMode: false })
