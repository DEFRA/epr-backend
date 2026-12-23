import { incrementCounter } from '#common/helpers/metrics.js'

/**
 * Records one transfer between the pools of a waste balance, valued at the
 * tonnage it moved: the metric's sample count is the number of transfers and
 * its sum the tonnage transferred.
 *
 * @param {number} tonnage
 */
export const recordWasteBalanceTransferred = async (tonnage) => {
  await incrementCounter('wasteBalance.transferredTonnage', {}, tonnage)
}
