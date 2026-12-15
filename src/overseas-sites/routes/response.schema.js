import Joi from 'joi'

import { resolvedMaterialSchema } from '#common/validation/organisation-enum-schemas.js'

import {
  ORS_FILE_RESULT_STATUS,
  ORS_IMPORT_STATUS
} from '../domain/import-status.js'
import { addressSchema, overseasSiteReadSchema } from '../repository/schema.js'

const orsImportStatusValueSchema = Joi.string()
  .valid(...Object.values(ORS_IMPORT_STATUS))
  .label('OrsImportStatusValue')

/** An overseas site as stored and served on creation. */
export const overseasSiteResponseSchema = overseasSiteReadSchema
  .keys({ address: addressSchema.label('OverseasSiteAddress').required() })
  .label('OverseasSite')

const adminListPagination = Joi.object({
  page: Joi.number().integer().required(),
  pageSize: Joi.number().integer().required(),
  totalItems: Joi.number().integer().required(),
  totalPages: Joi.number().integer().required(),
  hasNextPage: Joi.boolean().required(),
  hasPreviousPage: Joi.boolean().required()
}).label('AdminOverseasSitesPagination')

const adminListRow = Joi.object({
  orgId: Joi.number().integer().required(),
  registrationNumber: Joi.string().required(),
  accreditationNumber: Joi.string().allow(null).required(),
  orsId: Joi.string().required(),
  packagingWasteCategory: resolvedMaterialSchema.required(),
  destinationCountry: Joi.string().required(),
  overseasReprocessorName: Joi.string().required(),
  addressLine1: Joi.string().required(),
  addressLine2: Joi.string().allow(null).required(),
  cityOrTown: Joi.string().required(),
  stateProvinceOrRegion: Joi.string().allow(null).required(),
  postcode: Joi.string().allow(null).required(),
  coordinates: Joi.string().allow(null).required(),
  validFrom: Joi.string().isoDate().allow(null).required()
}).label('AdminOverseasSiteRow')

/** A page of the overseas sites on exporter registrations. */
export const adminOverseasSitesListResponseSchema = Joi.object({
  rows: Joi.array()
    .items(adminListRow)
    .label('AdminOverseasSiteRows')
    .required(),
  pagination: adminListPagination.required()
}).label('AdminOverseasSitesList')

const registrationServiceRow = Joi.object({
  orgId: Joi.number().integer().required(),
  registrationNumber: Joi.string().required(),
  packagingWasteCategory: resolvedMaterialSchema.required(),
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
}).label('RegistrationServiceOverseasSite')

/** The overseas sites the registration service holds. */
export const registrationServiceOverseasSitesResponseSchema = Joi.object({
  rows: Joi.array()
    .items(registrationServiceRow)
    .label('RegistrationServiceOverseasSiteRows')
    .required()
}).label('RegistrationServiceOverseasSites')

/** The status of an ORS import and the result for each file. */
export const orsImportStatusResponseSchema = Joi.object({
  status: orsImportStatusValueSchema.required(),
  files: Joi.array()
    .items(
      Joi.object({
        fileId: Joi.string().required(),
        fileName: Joi.string().required(),
        result: Joi.object({
          status: Joi.string()
            .valid(...Object.values(ORS_FILE_RESULT_STATUS))
            .label('OrsFileResultStatus')
            .required()
        })
          .unknown()
          .label('OrsImportFileResult')
          .allow(null)
          .required()
      }).label('OrsImportFile')
    )
    .label('OrsImportFiles')
    .required()
}).label('OrsImportStatus')

/** An ORS import just started, with where to upload its spreadsheet. */
export const orsImportCreatedResponseSchema = Joi.object({
  id: Joi.string().required(),
  uploadId: Joi.string().required(),
  status: orsImportStatusValueSchema.required(),
  uploadUrl: Joi.string().required(),
  statusUrl: Joi.string().required()
}).label('OrsImportCreated')
