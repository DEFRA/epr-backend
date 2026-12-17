import { testAppendEventsBehaviour } from './ledger-contract/appendEvents.contract.js'
import { testFindLedgerHeadBehaviour } from './ledger-contract/findLedgerHead.contract.js'
import { testFindLatestInLedgersBehaviour } from './ledger-contract/findLatestInLedgers.contract.js'
import { testFindEventsByPrnIdAfterBehaviour } from './ledger-contract/findEventsByPrnIdAfter.contract.js'
import { testFindAllInLedgerBehaviour } from './ledger-contract/findAllInLedger.contract.js'
import { testFindLatestSubmittedSummaryLogPerLedgerBehaviour } from './ledger-contract/findLatestSubmittedSummaryLogPerLedger.contract.js'
import { testDeleteAllInLedgerBehaviour } from './ledger-contract/deleteAllInLedger.contract.js'
import { testNumbersBehaviour } from './ledger-contract/numbers.contract.js'
import { testYearBehaviour } from './ledger-contract/year.contract.js'

export const testLedgerRepositoryContract = (it) => {
  testAppendEventsBehaviour(it)
  testFindLedgerHeadBehaviour(it)
  testFindLatestInLedgersBehaviour(it)
  testFindEventsByPrnIdAfterBehaviour(it)
  testFindAllInLedgerBehaviour(it)
  testFindLatestSubmittedSummaryLogPerLedgerBehaviour(it)
  testDeleteAllInLedgerBehaviour(it)
  testNumbersBehaviour(it)
  testYearBehaviour(it)
}
