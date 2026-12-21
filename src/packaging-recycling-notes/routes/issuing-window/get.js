import { prnIssuingWindow } from '#packaging-recycling-notes/domain/issuing-window.js'
import { prnWindowGet } from '../prn-window.js'
import { prnIssuingWindowResource } from './resource.js'

export const prnIssuingWindowGet = prnWindowGet(
  prnIssuingWindowResource,
  prnIssuingWindow
)
