import { StatusCodes } from 'http-status-codes'

import {
  LOGGING_EVENT_ACTIONS,
  LOGGING_EVENT_CATEGORIES
} from '#common/enums/index.js'
import { SCOPES } from '#common/helpers/auth/constants.js'
import { getAuthConfig } from '#common/helpers/auth/get-auth-config.js'
import {
  assertHasNoId,
  assertResourceType,
  assertSetsNone,
  failedPartOf,
  invalidRequestRefusal,
  JSON_API_MEDIA_TYPE,
  jsonApiResponse,
  negotiateJsonApi,
  noQuerySchema,
  refuseInvalidDocument,
  respondWithJsonApiErrors,
  validatedByJoi
} from '#common/helpers/json-api.js'
import { jsonApiFailure } from '#common/helpers/json-api-failure.js'
import { withCdpLogFields } from '#common/helpers/logging/cdp-boom.js'
import { ACCREDITATION_STATUS } from '#domain/organisations/model.js'
import { accreditationIdentifier } from '#organisation-read-model/index.js'
import {
  DECEMBER_WASTE_DECLARATION_WINDOW_STATUS,
  decemberWasteDeclarationWindow
} from '#packaging-recycling-notes/index.js'
import {
  commitWasteBalanceTransfer,
  WASTE_BALANCE_TRANSFER_OUTCOME
} from '#waste-balances/application/commit-waste-balance-transfer.js'
import { toLedgerUser } from '#waste-balances/application/ledger-user.js'
import { recordWasteBalanceTransferred } from '#waste-balances/application/metrics.js'
import { WASTE_BALANCE_TRANSFER_REJECTION } from '#waste-balances/domain/commands.js'
import { LedgerSlotConflictError } from '#waste-balances/repository/ledger-port.js'
import {
  ledgerIdAtPath,
  wasteBalanceNameOf
} from '#waste-balances/repository/ledger-schema.js'
import {
  createTransferDocumentSchema,
  ifMatchHeadersSchema,
  SERVER_SET_ATTRIBUTES,
  transferDocumentSchema,
  WASTE_BALANCE_TRANSFERS_TYPE
} from './waste-balance-transfer.schema.js'

/**
 * @import { Request, ResponseToolkit } from '@hapi/hapi'
 * @import { HapiRequest, HapiResponseToolkit, HumanCredentials } from '#common/hapi-types.js'
 * @import { Year } from '#common/helpers/dates/year.js'
 * @import { JsonApiError } from '#common/helpers/json-api-failure.js'
 * @import { ValidationFailure } from '#common/helpers/json-api.js'
 * @import { OrganisationNumber, RegistrationNumber } from '#domain/organisations/numbers.js'
 * @import { AccreditationCommon } from '#organisation-read-model/index.js'
 * @import { DecemberWasteWindow } from '#packaging-recycling-notes/index.js'
 * @import { WasteBalanceTransferOutcome } from '#waste-balances/application/commit-waste-balance-transfer.js'
 * @import { WasteBalanceTransferKind, WasteBalanceTransferredPayload } from '#waste-balances/repository/ledger-schema.js'
 * @import { WasteBalanceService } from '#waste-balances/index.js'
 */

/**
 * @typedef {{
 *   organisationNumber: OrganisationNumber,
 *   registrationNumber: RegistrationNumber,
 *   year: Year
 * }} AccreditationKey
 *
 * @typedef {HapiRequest & {
 *   params: AccreditationKey,
 *   app: { accreditation: AccreditationCommon },
 *   auth: { credentials: HumanCredentials },
 *   headers: { 'if-match': string },
 *   payload: {
 *     data: {
 *       type: string,
 *       id?: unknown,
 *       attributes: { kind: WasteBalanceTransferKind, tonnage: number }
 *     }
 *   },
 *   wasteBalanceService: WasteBalanceService
 * }} TransferRequest
 */

const refuseInvalidPath = invalidRequestRefusal(
  'The path does not name an accreditation'
)

const PRECONDITION_REQUIRED = 'precondition-required'

/**
 * Refuses a request with no `If-Match` (428) or one that is not a balance
 * version, then a document whose resource is not a transfer, then one that is
 * not a valid transfer, or else a request whose path or query is refused.
 *
 * @param {Request} request
 * @param {ResponseToolkit} h
 * @param {ValidationFailure} failure
 * @returns {never}
 */
const refuseInvalidTransferRequest = (request, h, failure) => {
  const part = failedPartOf(failure)
  if (part === 'headers') {
    throw failure.details[0].type === 'any.required'
      ? jsonApiFailure(StatusCodes.PRECONDITION_REQUIRED, [
          {
            code: PRECONDITION_REQUIRED,
            title:
              'Send the ETag of the waste balance the transfer is based on in If-Match'
          }
        ])
      : jsonApiFailure(StatusCodes.BAD_REQUEST, [
          {
            code: 'invalid-value',
            title: 'If-Match must be the ETag of the waste balance',
            detail: failure.message
          }
        ])
  }
  if (part !== 'payload') {
    return refuseInvalidPath(request, h, failure)
  }
  const type = /** @type {{ data?: { type?: unknown } }} */ (request.payload)
    ?.data?.type
  if (typeof type === 'string') {
    assertResourceType({ type }, WASTE_BALANCE_TRANSFERS_TYPE)
  }
  return refuseInvalidDocument(failure)
}

/**
 * A refusal, logged with the accreditation it was refused for.
 *
 * @param {number} statusCode
 * @param {Omit<JsonApiError, 'status'>} error
 * @param {string} accreditationNumber
 */
const transferRefusal = (statusCode, error, accreditationNumber) =>
  withCdpLogFields(jsonApiFailure(statusCode, [error]), error.code, {
    event: {
      action: LOGGING_EVENT_ACTIONS.REQUEST_FAILURE,
      reason: `accreditationNumber=${accreditationNumber} rejected=${error.code}`
    }
  })

/** @param {string} ifMatch - a strong ETag, `"<number>"` */
const versionOf = (ifMatch) => Number(ifMatch.slice(1, -1))

/**
 * @param {AccreditationKey} key
 * @param {number} number - the ledger event the transfer was recorded as
 */
const transferPath = (
  { organisationNumber, registrationNumber, year },
  number
) =>
  `/organisations/${organisationNumber}/registrations/${registrationNumber}/accreditations/${year}/waste-balance-transfers/${number}`

/**
 * The transfer as a JSON:API document. Its self link resolves once listing
 * transfers is served (PAE-2387).
 *
 * @param {AccreditationKey} key
 * @param {{ number: number, createdAt: Date }} event
 * @param {WasteBalanceTransferredPayload} transfer
 */
const toTransferDocument = (key, { number, createdAt }, transfer) => {
  const self = transferPath(key, number)
  return {
    data: {
      type: WASTE_BALANCE_TRANSFERS_TYPE,
      id: `${key.organisationNumber}/${key.registrationNumber}/${key.year}/${number}`,
      attributes: {
        kind: transfer.transferKind,
        tonnage: transfer.amount,
        from: wasteBalanceNameOf(transfer.fromPool),
        to: wasteBalanceNameOf(transfer.toPool),
        transferredAt: createdAt.toISOString()
      },
      relationships: { accreditation: { data: accreditationIdentifier(key) } },
      links: { self }
    },
    links: { self }
  }
}

/**
 * @param {Promise<T>} commit
 * @param {string} accreditationNumber
 * @returns {Promise<T>}
 * @template T
 */
const refusingSlotConflict = async (commit, accreditationNumber) => {
  try {
    return await commit
  } catch (error) {
    if (error instanceof LedgerSlotConflictError) {
      throw transferRefusal(
        StatusCodes.CONFLICT,
        {
          code: 'waste-balance-changed',
          title: 'The waste balance changed while the transfer was made'
        },
        accreditationNumber
      )
    }
    throw error
  }
}

/**
 * Refuses a transfer that can never happen whatever the version: from an
 * accreditation that is not approved, or outside the December waste window.
 *
 * @param {{
 *   accreditation: AccreditationCommon,
 *   year: Year,
 *   decemberWaste: DecemberWasteWindow
 * }} params
 */
const assertTransferable = ({ accreditation, year, decemberWaste }) => {
  if (accreditation.status.current !== ACCREDITATION_STATUS.APPROVED) {
    throw transferRefusal(
      StatusCodes.FORBIDDEN,
      {
        code: 'accreditation-not-approved',
        title: 'Only an approved accreditation can transfer its waste balance'
      },
      accreditation.accreditationNumber
    )
  }

  const window = decemberWasteDeclarationWindow(year, new Date(), decemberWaste)
  if (window.status !== DECEMBER_WASTE_DECLARATION_WINDOW_STATUS.OPEN) {
    throw transferRefusal(
      StatusCodes.CONFLICT,
      {
        code: 'waste-balance-transfers-closed',
        title:
          'A waste balance can only be transferred within the December waste window',
        meta: { reason: window.reason, period: window.period }
      },
      accreditation.accreditationNumber
    )
  }
}

/**
 * The refusal for a transfer that was not committed.
 *
 * @param {Exclude<WasteBalanceTransferOutcome, { status: 'committed' }>} outcome
 * @param {string} accreditationNumber
 */
const refusalOf = (outcome, accreditationNumber) => {
  if (outcome.status === WASTE_BALANCE_TRANSFER_OUTCOME.STALE) {
    return transferRefusal(
      StatusCodes.PRECONDITION_FAILED,
      {
        code: 'precondition-failed',
        title:
          'The waste balance has changed since the transfer was based on it'
      },
      accreditationNumber
    )
  }
  if (outcome.reason === WASTE_BALANCE_TRANSFER_REJECTION.NOTHING_TO_TRANSFER) {
    return transferRefusal(
      StatusCodes.CONFLICT,
      {
        code: WASTE_BALANCE_TRANSFER_REJECTION.NOTHING_TO_TRANSFER,
        title: 'The waste balance holds nothing this kind of transfer moves'
      },
      accreditationNumber
    )
  }
  return transferRefusal(
    StatusCodes.UNPROCESSABLE_ENTITY,
    {
      code: WASTE_BALANCE_TRANSFER_REJECTION.PART_TONNE_MISMATCH,
      title: 'The tonnage is not the part-tonne of the December waste balance',
      source: { pointer: '/data/attributes/tonnage' },
      meta: { amount: outcome.amount }
    },
    accreditationNumber
  )
}

/**
 * @param {TransferRequest['logger']} logger
 * @param {WasteBalanceTransferredPayload} transfer
 * @param {{ key: AccreditationKey, accreditationNumber: string, id: string }} transferred
 */
const logTransfer = (logger, transfer, { key, accreditationNumber, id }) =>
  logger.info({
    message: `Waste balance transferred: id=${id} organisationNumber=${key.organisationNumber} registrationNumber=${key.registrationNumber} accreditationNumber=${accreditationNumber} year=${key.year} kind=${transfer.transferKind} tonnage=${transfer.amount} from=${wasteBalanceNameOf(transfer.fromPool)} to=${wasteBalanceNameOf(transfer.toPool)}`,
    event: {
      category: LOGGING_EVENT_CATEGORIES.SERVER,
      action: LOGGING_EVENT_ACTIONS.REQUEST_SUCCESS,
      reference: accreditationNumber
    }
  })

/**
 * Transfers between the pools of an accreditation's waste balance what an
 * allowed kind moves (PAE-2385), inside the December waste window, based on
 * the version of the balance in `If-Match` (ADR 0063).
 *
 * @param {{ decemberWaste: DecemberWasteWindow }} options
 */
export const wasteBalanceTransfersPost = ({ decemberWaste }) => ({
  method: 'POST',
  options: {
    auth: getAuthConfig([SCOPES.organisationWrite]),
    tags: ['api'],
    payload: { allow: JSON_API_MEDIA_TYPE },
    ext: {
      onPreAuth: { method: negotiateJsonApi },
      onPreResponse: { method: respondWithJsonApiErrors }
    },
    validate: validatedByJoi(
      {
        headers: ifMatchHeadersSchema,
        query: noQuerySchema,
        payload: createTransferDocumentSchema
      },
      refuseInvalidTransferRequest
    ),
    response: { status: { [StatusCodes.CREATED]: transferDocumentSchema } }
  },
  /**
   * @param {TransferRequest} request
   * @param {HapiResponseToolkit} h
   */
  handler: async (request, h) => {
    const { params, payload, headers, auth } = request
    const { accreditation } = request.app
    const { data } = payload
    assertResourceType(data, WASTE_BALANCE_TRANSFERS_TYPE)
    assertHasNoId(data, 'The server gives a transfer its id')
    assertSetsNone(data.attributes, SERVER_SET_ATTRIBUTES)

    const ledgerId = ledgerIdAtPath(params, accreditation)
    const { accreditationNumber } = accreditation
    assertTransferable({ accreditation, year: params.year, decemberWaste })

    const { kind, tonnage } = data.attributes
    const outcome = await refusingSlotConflict(
      commitWasteBalanceTransfer({
        wasteBalanceService: request.wasteBalanceService,
        ledgerId,
        basedOn: versionOf(headers['if-match']),
        request: { kind, tonnage },
        user: toLedgerUser(auth.credentials)
      }),
      accreditationNumber
    )
    if (outcome.status !== WASTE_BALANCE_TRANSFER_OUTCOME.COMMITTED) {
      throw refusalOf(outcome, accreditationNumber)
    }

    const { event, transfer } = outcome
    const document = toTransferDocument(params, event, transfer)
    logTransfer(request.logger, transfer, {
      key: params,
      accreditationNumber,
      id: document.data.id
    })
    await recordWasteBalanceTransferred(transfer.amount)

    return jsonApiResponse(h, document, StatusCodes.CREATED).location(
      document.data.links.self
    )
  }
})
