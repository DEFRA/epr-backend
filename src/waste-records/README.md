# Waste records

This module stores the state of each row of each summary log an operator submits, classified for the waste balance, and reads those states back as waste records. It has no routes of its own. Summary logs writes the row states when a submission is staged, and reports, waste balances, market insights, tonnage monitoring and the waste records export read them.

Code outside the module imports from three entry points, and each lists its exports by name:

- **`index.js`** is the public interface: the waste record types and their schema, the key that names a row, the types of the row states repository and tonnage query ports and of the row states they hold, the services that read row states back, and the rule that rounds a row's tonnages for storage. It loads no route, adapter or Hapi code.
- **`plugin.js`** holds the MongoDB adapters for the row states repository and the tonnage query. Only code in `src/server`, `src/plugins` and `src/test` may import it.
- **`test-support.js`** holds what tests need: the in-memory repository and its plugin, the row state builders, the MongoDB repository factory and its collection name, and the MongoDB tonnage query. Only a test may import it. The test server registers the in-memory plugin.

[`src/modules.md`](../modules.md) describes the shape every module takes.

Lint refuses any other import into the module, but it cannot see a `vi.mock` path or a JSDoc type import.

## Shape

- **`domain/`** holds the waste record types and their schema, and the key that names a row.
- **`application/`** reads the row states a ledger holds at a summary log, and rounds a row's tonnages for storage.
- **`repository/`** is the row states port, its MongoDB and in-memory adapters and their contract tests, and the tonnage query port with its MongoDB adapter.
- **`duplicate-row-impact/`** measures, once the server starts, how far the rows stored with more than one state under one summary log reach into reports and live figures, and logs the counts and totals. It only reads, and it is temporary. `plugin.js` exports its plugin.

## Gaps from the guide

Each gap quotes the rule in [`src/modules.md`](../modules.md) that it departs from.

- **The tonnage query has only its MongoDB adapter,** with no in-memory adapter and no contract tests. The test server's default rejects, and a test that reads the query passes the MongoDB one. The rules: "The test server registers its in-memory adapter", and "A module's contract tests run every adapter of each port it provides."
- **`test-support.js`** exports the MongoDB repository factory, its collection name and the MongoDB tonnage query, for the tests outside the module that build or fill a real collection. The rule: "`test-support.js` holds the module's in-memory adapters, their plugins and its test builders."
- **`index.js` exports the services that read row states back, which combine two modules.** They find a ledger's head through waste balances, then read the row states at it, so importing `index.js` for a constant loads that code too. Summary logs and reports both call them, so they cannot sit with one caller. The rules: `index.js` "holds the module's types, including the type of each port it provides, its constants and its pure rules", and "A service that combines several modules' ports for one caller is built in the caller's module and is not a port of its own."
- **The non-prod data reset and some integration tests use the row states collection directly.** The data reset deletes from it, and the tonnage monitoring tests and the server's registration test insert into it or read it. The rule: a module's capability is used "only through its port, never through its adapter or its store".

Imports from code that is not yet in a module, such as `#summary-logs/domain/` or `#waste-balances/`, are out of scope here until that code is fenced.
