import {
  ISSUED_PRN_STATUSES,
  LEDGER_EVENT_KIND_TO_PRN_STATUS
} from '#packaging-recycling-notes/index.js'
import { wasteBalanceNameOf } from '../repository/ledger-schema.js'

/**
 * @import { LedgerEvent, LedgerBalanceSnapshot, LedgerEventKind, LedgerUserSummary, PrnPayload, SummaryLogSubmittedPayload, WasteBalanceLedgerId, WasteBalanceName, WasteBalanceTransferKind, WasteBalanceTransferredPayload } from '../repository/ledger-schema.js'
 * @import { WasteBalanceLedgerRepository } from '../repository/ledger-port.js'
 */

/**
 * @typedef {Object} LedgerBalance
 * @property {number} total Credits minus debits.
 * @property {number} available The total, minus the tonnage a created note
 *   holds back.
 * @property {number} [decemberTotal] The portion of `total` accrued from
 *   December-dated tonnage. The general portion is the difference. Absent when
 *   the balance has no December portion (an output accreditation, or a balance
 *   before its first December load).
 * @property {number} [decemberAvailable] The portion of `available` for
 *   December. Absent alongside `decemberTotal`.
 */

/**
 * Who wrote an event. Neither the name nor the email is promised: a machine
 * writer carries no email, and an event rebuilt from an older record carries
 * no name.
 *
 * @typedef {Object} LedgerActor
 * @property {string} id
 * @property {string} [name]
 * @property {string} [email]
 */

/**
 * What every event states, whichever thing it concerns.
 *
 * @typedef {Object} LedgerEventCommon
 * @property {number} number The event's position in its ledger, counting from
 *   one.
 * @property {LedgerEventKind} kind
 * @property {Date} createdAt
 * @property {LedgerActor} createdBy
 * @property {{ opening: LedgerBalance, closing: LedgerBalance }} balance The
 *   balance before and after the event.
 */

/**
 * `creditTotal` is the total the summary log itself states, not the amount the
 * balance moved. A submission moves the balance by the difference between its
 * total and the previous submission's.
 *
 * @typedef {LedgerEventCommon & {
 *   summaryLog: { id: string, creditTotal: number },
 *   prn?: never,
 *   transfer?: never
 * }} SummaryLogEventResource
 */

/**
 * `tonnage` is the tonnage of the note itself, not the amount the balance
 * moved. Accepting or rejecting a note moves neither total.
 *
 * @typedef {LedgerEventCommon & {
 *   prn: { id: string, prnNumber: string | null, tonnage: number },
 *   summaryLog?: never,
 *   transfer?: never
 * }} PrnEventResource
 */

/**
 * `tonnage` is the amount moved from one waste balance to the other. The totals do not
 * move.
 *
 * @typedef {LedgerEventCommon & {
 *   transfer: { kind: WasteBalanceTransferKind, tonnage: number, from: WasteBalanceName, to: WasteBalanceName },
 *   summaryLog?: never,
 *   prn?: never
 * }} WasteBalanceTransferEventResource
 */

/**
 * An event names the one thing it concerns, and naming two is a type error.
 *
 * Naming one and stating a `kind` belonging to the other is not. Tying `kind`
 * to the subject here needs a stored event discriminated on `kind`, and
 * `LedgerEventInsert` pairs the two through the insert schema instead. The
 * response schema refuses a mismatch at the wire.
 *
 * @typedef {SummaryLogEventResource | PrnEventResource | WasteBalanceTransferEventResource} LedgerEventResource
 */

/**
 * What a ledger read answers with. Its events mirror
 * `naturalKeyLedgerResponseSchema` in
 * `src/routes/v1/organisations/registrations/waste-balance-ledger-response.schema.js`
 * — keep the two in sync; the schema is the runtime gate, these typedefs are
 * the check-time gate.
 *
 * @typedef {Object} LedgerResource
 * @property {LedgerEventResource[]} events
 */

/**
 * Reads the notes an accreditation holds, among the ids asked for. Deleted
 * notes are not among them, so a ledger states null for every event of one.
 *
 * @typedef {Object} LedgerNoteReader
 * @property {(params: import('#packaging-recycling-notes/index.js').FindByIdsParams) => Promise<Array<{ id: string, prnNumber?: string | null }>>} findByIds
 */

/**
 * @param {LedgerBalanceSnapshot} snapshot
 * @returns {LedgerBalance}
 */
const toBalance = ({
  amount,
  availableAmount,
  decemberAmount,
  decemberAvailableAmount
}) => ({
  total: amount,
  available: availableAmount,
  // Surface the December split only when the balance carries one, so an output
  // accreditation's events read as having no December portion rather than zero.
  ...(decemberAmount !== undefined && {
    decemberTotal: decemberAmount,
    decemberAvailable: decemberAvailableAmount
  })
})

/**
 * @param {LedgerUserSummary} actor
 * @returns {LedgerActor}
 */
const toActor = ({ id, name, email }) => ({ id, name, email })

/**
 * The payload's own key tells the events apart: a summary log submission names
 * the log it credits, a PRN event names the note it concerns, and a transfer
 * names the pools it moves between.
 *
 * A stored event whose kind and payload disagree does not exist: both adapters
 * validate an insert against `ledgerEventInsertSchema`, which couples the two.
 *
 * @param {SummaryLogSubmittedPayload | PrnPayload | WasteBalanceTransferredPayload} payload
 * @returns {payload is SummaryLogSubmittedPayload}
 */
const creditsASummaryLog = (payload) => 'summaryLogId' in payload

/**
 * @param {SummaryLogSubmittedPayload | PrnPayload | WasteBalanceTransferredPayload} payload
 * @returns {payload is PrnPayload}
 */
const concernsANote = (payload) => 'prnId' in payload

/**
 * The notes this ledger has issued. A note's last event on the ledger gives
 * its status, because every event of a note is on its accreditation's ledger
 * and the events come in order.
 *
 * @param {LedgerEvent[]} events
 * @returns {string[]}
 */
const issuedNoteIds = (events) => {
  const noteStatuses = new Map(
    events.flatMap((event) =>
      concernsANote(event.payload)
        ? [[event.payload.prnId, LEDGER_EVENT_KIND_TO_PRN_STATUS[event.kind]]]
        : []
    )
  )
  return [...noteStatuses]
    .filter(([, status]) => ISSUED_PRN_STATUSES.has(status))
    .map(([noteId]) => noteId)
}

/**
 * The number each note was issued under, from the issue events that carry one.
 *
 * @param {LedgerEvent[]} events
 * @returns {Map<string, string | null>}
 */
const numbersOnIssueEvents = (events) =>
  new Map(
    events.flatMap(({ payload }) =>
      'prnNumber' in payload ? [[payload.prnId, payload.prnNumber]] : []
    )
  )

/**
 * The number of each note this ledger has issued. Only a note whose issue event
 * was stored without its number is read from the note reader.
 *
 * @param {LedgerNoteReader} noteReader
 * @param {WasteBalanceLedgerId} ledgerId
 * @param {LedgerEvent[]} events
 * @returns {Promise<Map<string, string | null>>}
 */
const noteNumbersById = async (noteReader, ledgerId, events) => {
  const { organisationNumber, registrationNumber, accreditationNumber } =
    ledgerId

  if (accreditationNumber === null) {
    return new Map()
  }

  const numbers = numbersOnIssueEvents(events)
  const noteIds = issuedNoteIds(events).filter((id) => !numbers.has(id))

  if (noteIds.length === 0) {
    return numbers
  }

  const notes = await noteReader.findByIds({
    organisationNumber,
    registrationNumber,
    accreditationNumber,
    ids: noteIds
  })

  for (const note of notes) {
    numbers.set(note.id, note.prnNumber ?? null)
  }
  return numbers
}

/**
 * @param {LedgerEvent} event
 * @param {Map<string, string | null>} noteNumbers
 * @returns {LedgerEventResource}
 */
const toEventResource = (event, noteNumbers) => {
  const common = {
    number: event.number,
    kind: event.kind,
    createdAt: event.createdAt,
    createdBy: toActor(event.createdBy),
    balance: {
      opening: toBalance(event.openingBalance),
      closing: toBalance(event.closingBalance)
    }
  }

  const { payload } = event

  if (creditsASummaryLog(payload)) {
    return {
      ...common,
      summaryLog: { id: payload.summaryLogId, creditTotal: payload.creditTotal }
    }
  }

  if (concernsANote(payload)) {
    return {
      ...common,
      prn: {
        id: payload.prnId,
        prnNumber: noteNumbers.get(payload.prnId) ?? null,
        tonnage: payload.amount
      }
    }
  }

  return {
    ...common,
    transfer: {
      kind: payload.transferKind,
      tonnage: payload.amount,
      from: wasteBalanceNameOf(payload.fromPool),
      to: wasteBalanceNameOf(payload.toPool)
    }
  }
}

/**
 * Reads one waste balance ledger.
 *
 * The whole ledger comes back. A ledger holds one event per submission and per
 * PRN decision or transfer, so the count follows the operator's own activity rather than
 * the size of the service. The `events` key leaves room to page it later
 * without changing the shape.
 *
 * @param {WasteBalanceLedgerRepository} ledgerRepository
 * @param {LedgerNoteReader} noteReader
 * @param {WasteBalanceLedgerId} ledgerId - The registration or accreditation
 *   whose ledger is read.
 * @returns {Promise<LedgerResource>}
 */
export const readLedger = async (ledgerRepository, noteReader, ledgerId) => {
  const { value: events } = await ledgerRepository.findAllInLedger(ledgerId)
  const noteNumbers = await noteNumbersById(noteReader, ledgerId, events)

  return {
    events: events.map((event) => toEventResource(event, noteNumbers))
  }
}
