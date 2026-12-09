/** @import { PackagingRecyclingNote } from '#packaging-recycling-notes/domain/model.js' */

import { PRN_STATUS } from '#packaging-recycling-notes/domain/model.js'
import {
  PRN_YEAR,
  TEST_ORGANISATION_NUMBER,
  TEST_REGISTRATION,
  buildAccreditationSnapshot
} from '#packaging-recycling-notes/repository/contract/test-data.js'

const prnId = '507f1f77bcf86cd799439011'
const prnNumber = 'ER2600001'
const draftDate = '2026-01-10T10:00:00Z'
const authorisedDate = '2026-01-12T10:00:00Z'
const issuedDate = '2026-01-15T10:00:00Z'

const creator = { id: 'user-123', name: 'Test User' }
const issuer = { id: 'user-issuer', name: 'Issuer User' }

/**
 * @param {Partial<PackagingRecyclingNote>} [overrides]
 * @returns {PackagingRecyclingNote}
 */
export const createMockIssuedPrn = (overrides = {}) => ({
  id: prnId,
  schemaVersion: 2,
  version: 1,
  prnNumber,
  organisation: {
    organisationNumber: TEST_ORGANISATION_NUMBER,
    name: 'Test Organisation'
  },
  registration: TEST_REGISTRATION,
  accreditation: buildAccreditationSnapshot(),
  obligationYear: PRN_YEAR,
  issuedToOrganisation: {
    id: 'producer-org-789',
    name: 'Producer Org'
  },
  tonnage: 100,
  isExport: false,
  isDecemberWaste: false,
  notes: 'Test notes',
  status: {
    currentStatus: PRN_STATUS.AWAITING_ACCEPTANCE,
    currentStatusAt: new Date(issuedDate),
    created: {
      at: new Date(authorisedDate),
      by: creator
    },
    issued: {
      at: new Date(issuedDate),
      by: { ...issuer, position: 'Manager' }
    },
    history: [
      {
        status: PRN_STATUS.DRAFT,
        at: new Date(draftDate),
        by: creator
      },
      {
        status: PRN_STATUS.AWAITING_AUTHORISATION,
        at: new Date(authorisedDate),
        by: creator
      },
      {
        status: PRN_STATUS.AWAITING_ACCEPTANCE,
        at: new Date(issuedDate),
        by: issuer
      }
    ]
  },
  createdAt: new Date(draftDate),
  createdBy: creator,
  updatedAt: new Date(issuedDate),
  updatedBy: issuer,
  ...overrides
})
