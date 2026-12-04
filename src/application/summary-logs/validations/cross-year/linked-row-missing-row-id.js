import { PREVIOUS_YEAR_LINK_STATUS } from '#domain/summary-logs/linked-row.js'
import { CLASSIFICATION_REASON } from '#domain/summary-logs/table-schemas/shared/classification-reason.js'
import { ROW_OUTCOME } from '#domain/summary-logs/table-schemas/validation-pipeline.js'

import { toApplicationIssue } from '../data-syntax.js'

/** @import {ValidationIssue} from '#common/validation/validation-issues.js' */
/** @import {PreviousYearLink} from '../../fill-in-linked-rows.js' */
/** @import {RowIssueLocation} from './index.js' */

/**
 * A row with no Row ID of its own cannot hold a link to a previous year's row
 * it found. One whose link was not found gets only the not-found error.
 *
 * @param {{
 *   previousYearLink: PreviousYearLink,
 *   rowIdField: string,
 *   issueLocation: RowIssueLocation
 * }} params
 * @returns {readonly ValidationIssue[]}
 */
export const linkedRowMissingRowId = ({
  previousYearLink,
  rowIdField,
  issueLocation
}) =>
  previousYearLink.status === PREVIOUS_YEAR_LINK_STATUS.FOUND
    ? [
        toApplicationIssue({
          issue: {
            code: CLASSIFICATION_REASON.MISSING_REQUIRED_FIELD,
            field: rowIdField
          },
          classification: { outcome: ROW_OUTCOME.REJECTED },
          ...issueLocation
        })
      ]
    : []
