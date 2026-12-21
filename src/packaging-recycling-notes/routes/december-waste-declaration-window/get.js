import { decemberWasteDeclarationWindow } from '#packaging-recycling-notes/domain/december-waste-window.js'
import { prnWindowGet } from '../prn-window.js'
import { decemberWasteDeclarationWindowResource } from './resource.js'

/**
 * @import { DecemberWasteWindow } from '#packaging-recycling-notes/domain/december-waste-window.js'
 */

/**
 * @param {{ decemberWaste: DecemberWasteWindow }} options
 */
export const decemberWasteDeclarationWindowGet = ({ decemberWaste }) =>
  prnWindowGet(decemberWasteDeclarationWindowResource, (year, now) =>
    decemberWasteDeclarationWindow(year, now, decemberWaste)
  )
