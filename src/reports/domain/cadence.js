/** @import { AccreditationNumber } from '#domain/organisations/numbers.js' */

export const CADENCE = Object.freeze({
  monthly: 'monthly',
  quarterly: 'quarterly'
})

/**
 * @typedef {keyof typeof CADENCE} Cadence
 */

/**
 * @typedef {'registeredOnly' | 'accredited'} ReportKind
 */

/** @satisfies {Readonly<Record<ReportKind, Cadence>>} */
export const CADENCE_BY_KIND = Object.freeze({
  registeredOnly: CADENCE.quarterly,
  accredited: CADENCE.monthly
})

/** @type {Readonly<Record<Cadence, ReportKind>>} */
export const KIND_BY_CADENCE = Object.freeze({
  quarterly: 'registeredOnly',
  monthly: 'accredited'
})

export const MONTHS_PER_PERIOD = Object.freeze({
  [CADENCE.monthly]: 1,
  [CADENCE.quarterly]: 3
})

/**
 * @typedef {{ cadence: typeof CADENCE_BY_KIND.accredited, accreditationNumber: AccreditationNumber }
 *   | { cadence: typeof CADENCE_BY_KIND.registeredOnly, accreditationNumber: null }} CadenceAccreditation
 */

/**
 * @type {{ [C in Cadence]: (accreditationNumber: AccreditationNumber | null | undefined) => CadenceAccreditation }}
 */
const CADENCE_ACCREDITATION = {
  [CADENCE_BY_KIND.accredited]: (accreditationNumber) => {
    if (!accreditationNumber) {
      throw new Error(
        `A ${CADENCE_BY_KIND.accredited} report needs an accreditation number`
      )
    }
    return { cadence: CADENCE_BY_KIND.accredited, accreditationNumber }
  },
  [CADENCE_BY_KIND.registeredOnly]: () => ({
    cadence: CADENCE_BY_KIND.registeredOnly,
    accreditationNumber: null
  })
}

/**
 * @param {Cadence} cadence
 * @param {AccreditationNumber | null | undefined} accreditationNumber
 * @returns {CadenceAccreditation}
 */
export const cadenceAccreditationFor = (cadence, accreditationNumber) =>
  CADENCE_ACCREDITATION[cadence](accreditationNumber)
