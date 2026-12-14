import Joi from 'joi'

const optionalText = () => Joi.string().allow(null).optional()

const address = Joi.object({
  line1: Joi.string().required(),
  line2: optionalText(),
  townOrCity: Joi.string().required(),
  stateOrRegion: optionalText(),
  postcode: optionalText()
})

/** An overseas site as stored and served on creation. */
export const overseasSiteResponseSchema = Joi.object({
  id: Joi.string().required(),
  name: Joi.string().required(),
  address: address.required(),
  country: Joi.string().required(),
  coordinates: optionalText(),
  validFrom: Joi.date().allow(null).optional(),
  createdAt: Joi.date().required(),
  updatedAt: Joi.date().required()
}).label('OverseasSite')

const adminListPagination = Joi.object({
  page: Joi.number().integer().required(),
  pageSize: Joi.number().integer().required(),
  totalItems: Joi.number().integer().required(),
  totalPages: Joi.number().integer().required(),
  hasNextPage: Joi.boolean().required(),
  hasPreviousPage: Joi.boolean().required()
})

const adminListRow = Joi.object({
  orgId: Joi.number().integer().required(),
  registrationNumber: Joi.string().required(),
  accreditationNumber: Joi.string().allow(null).required(),
  orsId: Joi.string().required(),
  packagingWasteCategory: Joi.string().required(),
  destinationCountry: Joi.string().required(),
  overseasReprocessorName: Joi.string().required(),
  addressLine1: Joi.string().required(),
  addressLine2: Joi.string().allow(null).required(),
  cityOrTown: Joi.string().required(),
  stateProvinceOrRegion: Joi.string().allow(null).required(),
  postcode: Joi.string().allow(null).required(),
  coordinates: Joi.string().allow(null).required(),
  validFrom: Joi.string().isoDate().allow(null).required()
})

/** A page of the overseas sites on exporter registrations. */
export const adminOverseasSitesListResponseSchema = Joi.object({
  rows: Joi.array().items(adminListRow).required(),
  pagination: adminListPagination.required()
}).label('AdminOverseasSitesList')

const registrationServiceRow = Joi.object({
  orgId: Joi.number().integer().required(),
  registrationNumber: Joi.string().required(),
  packagingWasteCategory: Joi.string().required(),
  year: Joi.number().integer().required(),
  applicationReference: Joi.string().allow(null).required(),
  applicationStatus: Joi.string().required(),
  applicationCreatedAt: Joi.string().allow(null).required(),
  accreditationNumber: Joi.string().allow(null).required(),
  siteId: Joi.number().integer().required(),
  orsId: Joi.string().allow(null).required(),
  selected: Joi.boolean().required(),
  overseasReprocessorName: Joi.string().required(),
  formattedAddress: Joi.string().allow(null).required(),
  destinationCountry: Joi.string().allow(null).required(),
  addressLine1: Joi.string().allow(null).required(),
  addressLine2: Joi.string().allow(null).required(),
  cityOrTown: Joi.string().allow(null).required(),
  coordinates: Joi.string().allow(null).required()
})

/** The overseas sites the registration service holds. */
export const registrationServiceOverseasSitesResponseSchema = Joi.object({
  rows: Joi.array().items(registrationServiceRow).required()
}).label('RegistrationServiceOverseasSites')

/** The status of an ORS import and the result for each file. */
export const orsImportStatusResponseSchema = Joi.object({
  status: Joi.string().required(),
  files: Joi.array()
    .items(
      Joi.object({
        fileId: Joi.string().required(),
        fileName: Joi.string().required(),
        result: Joi.object().unknown().allow(null).required()
      })
    )
    .required()
}).label('OrsImportStatus')

/** An ORS import just started, with where to upload its spreadsheet. */
export const orsImportCreatedResponseSchema = Joi.object({
  id: Joi.string().required(),
  uploadId: Joi.string().required(),
  status: Joi.string().required(),
  uploadUrl: Joi.string().required(),
  statusUrl: Joi.string().required()
}).label('OrsImportCreated')
