import { WASTE_PROCESSING_TYPE } from '#domain/organisations/model.js'
import { getProcessCode } from '#packaging-recycling-notes/domain/get-process-code.js'
import { isRegulatorCancellable } from '#packaging-recycling-notes/domain/issuing-window.js'
import { issuedPrnNumber } from '#packaging-recycling-notes/domain/model.js'

/**
 * @typedef {import('#packaging-recycling-notes/domain/model.js').PackagingRecyclingNote} PackagingRecyclingNote
 */

/**
 * @param {PackagingRecyclingNote} prn
 */
export const mapToAdminPrn = (prn) => ({
  id: prn.id,
  prnNumber: issuedPrnNumber(prn) ?? null,
  status: prn.status.currentStatus,
  issuedToOrganisation: prn.issuedToOrganisation,
  tonnage: prn.tonnage,
  material: prn.accreditation.material,
  processToBeUsed: getProcessCode(prn.accreditation.material),
  isDecemberWaste: prn.isDecemberWaste,
  obligationYear: prn.obligationYear,
  notes: prn.notes ?? null,
  issuedAt: prn.status.issued?.at ?? null,
  issuedBy: prn.status.issued?.by ?? null,
  accreditationNumber: prn.accreditation.accreditationNumber ?? null,
  accreditationYear: prn.accreditation.accreditationYear,
  submittedToRegulator: prn.accreditation.submittedToRegulator ?? null,
  wasteProcessingType: prn.isExport
    ? WASTE_PROCESSING_TYPE.EXPORTER
    : WASTE_PROCESSING_TYPE.REPROCESSOR,
  organisationName: prn.organisation.name,
  createdAt: prn.createdAt,
  regulatorCancellable: isRegulatorCancellable(
    prn.status.currentStatus,
    prn.accreditation.accreditationYear,
    new Date()
  )
})
