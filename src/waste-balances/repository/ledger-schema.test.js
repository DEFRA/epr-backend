import { describe, it, expect } from 'vitest'

import {
  LEDGER_EVENT_KIND,
  LEDGER_ID_GROUP_KEY,
  isSameLedger,
  ledgerEventInsertSchema,
  ledgerIdAtPath,
  ledgerKey,
  pickLedgerId
} from './ledger-schema.js'
import { toYear } from '#common/helpers/dates/year.js'
import {
  toAccreditationNumber,
  toOrganisationNumber,
  toRegistrationNumber
} from '#domain/organisations/numbers.js'
import {
  buildLedgerEvent,
  buildPrnCreatedEvent,
  buildPrnIssuedEvent,
  buildPrnCreationCancelledEvent,
  buildPrnCancelledAfterIssueEvent,
  buildPrnAcceptedEvent,
  buildPrnRejectedEvent,
  buildWasteBalanceTransferredEvent
} from './ledger-test-helpers.js'
import {
  validateLedgerEventInsert,
  validateLedgerEventRead
} from './ledger-validation.js'
import { expectValidationError } from '#common/validation/validation-test-helpers.js'

const validate = (data) =>
  ledgerEventInsertSchema.validate(data, {
    abortEarly: false,
    stripUnknown: true
  })

describe('ledger event insert schema', () => {
  it('accepts a valid summary-log-submitted event', () => {
    const { error } = validate(buildLedgerEvent())
    expect(error).toBeUndefined()
  })

  it('accepts a valid prn-created event', () => {
    const { error } = validate(buildPrnCreatedEvent())
    expect(error).toBeUndefined()
  })

  it('keeps the number on a prn-issued event', () => {
    const payload = { prnId: 'prn-1', amount: 50, prnNumber: 'ER2612345' }
    const { error, value } = validate(
      buildLedgerEvent({ kind: LEDGER_EVENT_KIND.PRN_ISSUED, payload })
    )
    expect(error).toBeUndefined()
    expect(value.payload).toEqual(payload)
  })

  it('rejects a prn-issued event without a number', () => {
    const { error } = validate(
      buildLedgerEvent({
        kind: LEDGER_EVENT_KIND.PRN_ISSUED,
        payload: { prnId: 'prn-1', amount: 50 }
      })
    )
    expect(error?.message).toBe('"payload.prnNumber" is required')
  })

  it.each([
    LEDGER_EVENT_KIND.PRN_CREATED,
    LEDGER_EVENT_KIND.PRN_CREATION_CANCELLED,
    LEDGER_EVENT_KIND.PRN_CANCELLED_AFTER_ISSUE,
    LEDGER_EVENT_KIND.PRN_ACCEPTED,
    LEDGER_EVENT_KIND.PRN_REJECTED
  ])('rejects a %s event that carries a number', (kind) => {
    const { error } = validate(
      buildLedgerEvent({
        kind,
        payload: { prnId: 'prn-1', amount: 50, prnNumber: 'ER2612345' }
      })
    )
    expect(error?.message).toBe('"payload.prnNumber" is not allowed')
  })

  it('accepts a valid prn-creation-cancelled event', () => {
    const { error } = validate(
      buildLedgerEvent({
        kind: LEDGER_EVENT_KIND.PRN_CREATION_CANCELLED,
        payload: { prnId: 'prn-1', amount: 50 }
      })
    )
    expect(error).toBeUndefined()
  })

  it('accepts a valid prn-cancelled-after-issue event', () => {
    const { error } = validate(
      buildLedgerEvent({
        kind: LEDGER_EVENT_KIND.PRN_CANCELLED_AFTER_ISSUE,
        payload: { prnId: 'prn-1', amount: 50 }
      })
    )
    expect(error).toBeUndefined()
  })

  it('accepts a valid prn-accepted event', () => {
    const { error } = validate(
      buildLedgerEvent({
        kind: LEDGER_EVENT_KIND.PRN_ACCEPTED,
        payload: { prnId: 'prn-1', amount: 50 }
      })
    )
    expect(error).toBeUndefined()
  })

  it('accepts a prn-accepted event with an obligation year', () => {
    const { error } = validate(
      buildLedgerEvent({
        kind: LEDGER_EVENT_KIND.PRN_ACCEPTED,
        payload: { prnId: 'prn-1', amount: 50, obligationYear: 2027 }
      })
    )
    expect(error).toBeUndefined()
  })

  it('accepts a valid prn-rejected event', () => {
    const { error } = validate(
      buildLedgerEvent({
        kind: LEDGER_EVENT_KIND.PRN_REJECTED,
        payload: { prnId: 'prn-1', amount: 50 }
      })
    )
    expect(error).toBeUndefined()
  })

  it('accepts a valid waste-balance-transferred event', () => {
    const { error } = validate(buildWasteBalanceTransferredEvent())
    expect(error).toBeUndefined()
  })

  it.each([
    { field: 'transferKind', value: 'wholeDecemberTonnes' },
    { field: 'amount', value: 0 },
    { field: 'fromPool', value: 'january' },
    { field: 'toPool', value: undefined }
  ])(
    'rejects a waste-balance-transferred event whose $field is $value',
    ({ field, value }) => {
      const event = buildWasteBalanceTransferredEvent()
      const { error } = validate({
        ...event,
        payload: { ...event.payload, [field]: value }
      })
      expect(error).toBeDefined()
    }
  )

  it('rejects a waste-balance-transferred event in a registered-only ledger', () => {
    const { error } = validate(
      buildWasteBalanceTransferredEvent({ accreditationNumber: null })
    )
    expect(error).toBeDefined()
  })

  it('rejects unknown kind values', () => {
    const { error } = validate(buildLedgerEvent({ kind: 'unknown-kind' }))
    expect(error).toBeDefined()
  })

  it('rejects missing required top-level fields', () => {
    const details = expectValidationError(
      ledgerEventInsertSchema,
      {},
      {
        abortEarly: false,
        stripUnknown: true
      }
    )
    const missingFields = details.map((d) => d.path[0])
    expect(missingFields).toContain('registrationNumber')
    expect(missingFields).toContain('number')
    expect(missingFields).toContain('kind')
    expect(missingFields).toContain('openingBalance')
    expect(missingFields).toContain('closingBalance')
    expect(missingFields).toContain('createdAt')
    expect(missingFields).toContain('createdBy')
  })

  it('rejects mismatched kind/payload — prn-created with summaryLogId payload', () => {
    const { error } = validate(
      buildLedgerEvent({
        kind: LEDGER_EVENT_KIND.PRN_CREATED,
        payload: { summaryLogId: 'log-1', creditTotal: 100 }
      })
    )
    expect(error).toBeDefined()
  })

  it('rejects mismatched kind/payload — summary-log-submitted with prnId payload', () => {
    const { error } = validate(
      buildLedgerEvent({
        kind: LEDGER_EVENT_KIND.SUMMARY_LOG_SUBMITTED,
        payload: { prnId: 'prn-1', amount: 50 }
      })
    )
    expect(error).toBeDefined()
  })

  it('preserves email on createdBy', () => {
    const { value } = validate(
      buildLedgerEvent({
        createdBy: {
          id: 'user-1',
          name: 'Test User',
          email: 'user@example.test'
        }
      })
    )
    expect(value.createdBy.email).toBe('user@example.test')
  })

  it('accepts createdBy without name', () => {
    const { error } = validate(
      buildLedgerEvent({
        createdBy: { id: 'user-1', email: 'user@example.test' }
      })
    )
    expect(error).toBeUndefined()
  })

  it('accepts accreditationNumber: null for registered-only ledgers', () => {
    const { error } = validate(buildLedgerEvent({ accreditationNumber: null }))
    expect(error).toBeUndefined()
  })

  it('rejects an event written without the numbers', () => {
    const {
      organisationNumber: _organisationNumber,
      registrationNumber: _registrationNumber,
      accreditationNumber: _accreditationNumber,
      ...withoutNumbers
    } = buildLedgerEvent()
    const { error } = validate(withoutNumbers)
    expect(error?.details.map(({ path }) => path[0])).toEqual([
      'organisationNumber',
      'registrationNumber',
      'accreditationNumber'
    ])
  })

  it('rejects PRN kinds when accreditationNumber is null', () => {
    const { error } = validate(
      buildLedgerEvent({
        accreditationNumber: null,
        kind: LEDGER_EVENT_KIND.PRN_CREATED,
        payload: { prnId: 'prn-1', amount: 50 }
      })
    )
    expect(error).toBeDefined()
  })

  it('rejects prn-accepted when accreditationNumber is null', () => {
    const { error } = validate(
      buildLedgerEvent({
        accreditationNumber: null,
        kind: LEDGER_EVENT_KIND.PRN_ACCEPTED,
        payload: { prnId: 'prn-1', amount: 50 }
      })
    )
    expect(error).toBeDefined()
  })

  it('rejects prn-rejected when accreditationNumber is null', () => {
    const { error } = validate(
      buildLedgerEvent({
        accreditationNumber: null,
        kind: LEDGER_EVENT_KIND.PRN_REJECTED,
        payload: { prnId: 'prn-1', amount: 50 }
      })
    )
    expect(error).toBeDefined()
  })

  it('rejects number less than 1', () => {
    const { error } = validate(buildLedgerEvent({ number: 0 }))
    expect(error).toBeDefined()
  })

  it('accepts closing balance with zero values', () => {
    const { error } = validate(
      buildLedgerEvent({
        closingBalance: { amount: 0, availableAmount: 0 }
      })
    )
    expect(error).toBeUndefined()
  })

  it('accepts convenience builder output for prn-issued', () => {
    const { error } = validate(buildPrnIssuedEvent())
    expect(error).toBeUndefined()
  })

  it('accepts convenience builder output for prn-creation-cancelled', () => {
    const { error } = validate(buildPrnCreationCancelledEvent())
    expect(error).toBeUndefined()
  })

  it('accepts convenience builder output for prn-cancelled-after-issue', () => {
    const { error } = validate(buildPrnCancelledAfterIssueEvent())
    expect(error).toBeUndefined()
  })

  it('accepts convenience builder output for prn-accepted', () => {
    const { error } = validate(buildPrnAcceptedEvent())
    expect(error).toBeUndefined()
  })

  it('accepts convenience builder output for prn-rejected', () => {
    const { error } = validate(buildPrnRejectedEvent())
    expect(error).toBeUndefined()
  })
})

describe('ledger event validation', () => {
  describe('validateLedgerEventInsert', () => {
    it('returns the validated event for valid input', () => {
      const event = buildLedgerEvent()
      const result = validateLedgerEventInsert(event)
      expect(result.registrationNumber).toBe(event.registrationNumber)
    })

    it('does not store the ids of the ledger', () => {
      const result = validateLedgerEventInsert({
        ...buildLedgerEvent(),
        organisationId: 'org-1',
        registrationId: 'reg-1',
        accreditationId: 'acc-1'
      })
      expect(result).not.toHaveProperty('organisationId')
      expect(result).not.toHaveProperty('registrationId')
      expect(result).not.toHaveProperty('accreditationId')
    })

    it('throws Boom.badData for invalid input', () => {
      expect(() => validateLedgerEventInsert({})).toThrow(
        /Invalid ledger event data/
      )
    })
  })

  describe('validateLedgerEventRead', () => {
    it('returns the stored event as written', () => {
      const event = buildLedgerEvent()
      expect(validateLedgerEventRead(event)).toEqual(event)
    })

    it('reads a PRN event of another kind stored with a number, without it', () => {
      const event = buildPrnAcceptedEvent()
      expect(
        validateLedgerEventRead({
          ...event,
          payload: { ...event.payload, prnNumber: 'ER2612345' }
        })
      ).toEqual(event)
    })

    it('reads a prn-issued event stored without a number', () => {
      const event = buildPrnIssuedEvent({
        payload: { prnId: 'prn-1', amount: 50 }
      })
      expect(validateLedgerEventRead(event)).toEqual(event)
    })

    it('refuses an event stored without the numbers', () => {
      const {
        organisationNumber: _organisationNumber,
        registrationNumber: _registrationNumber,
        accreditationNumber: _accreditationNumber,
        ...storedWithoutNumbers
      } = buildLedgerEvent()
      expect(() => validateLedgerEventRead(storedWithoutNumbers)).toThrow(
        '"organisationNumber" is required'
      )
    })

    it('reads an event stored with the ids of its ledger, without them', () => {
      const event = buildLedgerEvent()
      const result = validateLedgerEventRead({
        ...event,
        organisationId: 'org-1',
        registrationId: 'reg-1',
        accreditationId: 'acc-1'
      })
      expect(result).toEqual(event)
    })

    it('keeps the document id the store gave the event', () => {
      const event = buildLedgerEvent()
      const result = validateLedgerEventRead({ _id: 'mongo-1', ...event })
      expect(result).not.toHaveProperty('_id')
      expect(result).toEqual(event)
    })

    it('names the event by its ledger and number when it refuses one', () => {
      const event = buildLedgerEvent({ number: 7 })
      expect(() =>
        validateLedgerEventRead({ ...event, closingBalance: undefined })
      ).toThrow(
        /Invalid ledger event for organisation .* registration .* accreditation .* number 7/
      )
    })
  })
})

describe('ledger id', () => {
  const ledgerId = {
    organisationNumber: toOrganisationNumber('500001'),
    registrationNumber: toRegistrationNumber('R25SR500001'),
    accreditationNumber: toAccreditationNumber('ACC-1'),
    year: toYear(2026)
  }

  it('picks only the ledger id from a record', () => {
    const event = { ...ledgerId, number: 3, kind: 'x' }

    expect(pickLedgerId(event)).toStrictEqual(ledgerId)
  })

  it('resolves a path to the accreditation ledger when it names an accreditation', () => {
    const { accreditationNumber, ...path } = ledgerId

    expect(ledgerIdAtPath(path, { accreditationNumber })).toStrictEqual(
      ledgerId
    )
  })

  it('resolves a path with no accreditation to the registered-only ledger', () => {
    const { accreditationNumber: _, ...path } = ledgerId

    expect(ledgerIdAtPath(path, null)).toStrictEqual({
      ...ledgerId,
      accreditationNumber: null
    })
    expect(ledgerIdAtPath(path, undefined)).toStrictEqual({
      ...ledgerId,
      accreditationNumber: null
    })
  })

  it('tells ledgers of different years apart', () => {
    const nextYear = { ...ledgerId, year: toYear(2027) }

    expect(isSameLedger(ledgerId, { ...ledgerId })).toBe(true)
    expect(isSameLedger(ledgerId, nextYear)).toBe(false)
    expect(ledgerKey(ledgerId)).not.toBe(ledgerKey(nextYear))
  })

  it('groups by every field of the ledger id', () => {
    expect(LEDGER_ID_GROUP_KEY).toStrictEqual({
      organisationNumber: '$organisationNumber',
      registrationNumber: '$registrationNumber',
      accreditationNumber: '$accreditationNumber',
      year: '$year'
    })
  })
})
