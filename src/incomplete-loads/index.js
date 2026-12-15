/**
 * Incomplete loads
 *
 * Tells an exporter whether a year's stream has incomplete loads it can list,
 * and lists them.
 * Its README names the module's entry points.
 *
 * @module incomplete-loads
 */

/** Open: a client treats a status it does not know as not available. */
export const INCOMPLETE_LOADS_STATUS = Object.freeze(
  /** @type {const} */ ({
    NOT_AN_EXPORTER: 'notAnExporter',
    NOT_LINKABLE: 'notLinkable',
    NO_ACCREDITATION: 'noAccreditation',
    NO_SUBMITTED_SUMMARY_LOG: 'noSubmittedSummaryLog',
    NO_INCOMPLETE_LOADS: 'noIncompleteLoads',
    AVAILABLE: 'available'
  })
)

/** @typedef {typeof INCOMPLETE_LOADS_STATUS[keyof typeof INCOMPLETE_LOADS_STATUS]} IncompleteLoadsStatus */
