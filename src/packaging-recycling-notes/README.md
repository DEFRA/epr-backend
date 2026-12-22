# Packaging recycling notes

This module creates packaging recycling notes (PRNs), moves them through their statuses and serves them, with the tonnage they issue.

Code outside the module imports from three entry points, and each lists its exports by name:

- **`index.js`** is the public interface: the PRN types and statuses, the statuses that count as issued, the status each ledger event leads to, the types of its three ports, and the functions other modules call. It loads no route, adapter or Hapi code.
- **`plugin.js`** holds the module's production plugins: the PRN routes, the MongoDB adapters of the PRN repository and the ledger checkpoints repository, the PRN events plugin, and the startup sweep that repairs PRNs whose stored status lags their ledger. Only code in `src/server`, `src/plugins` and `src/test` may import it.
- **`test-support.js`** holds what tests need: the in-memory PRN repository and its plugin, the in-memory ledger checkpoints repository's plugin, the MongoDB PRN repository and its collection name, the MongoDB ledger checkpoints repository, and the PRN builders. Only a test may import it. The test server registers the in-memory repositories' plugins.

[`src/modules.md`](../modules.md) describes the shape every module takes.

Lint refuses any other import into the module, but it cannot see a `vi.mock` path or a JSDoc type import.

## Shape

- **`domain/`** holds the PRN types and the rules over them.
- **`application/`** issues and moves PRNs, raises their events, works out their tonnage and repairs stale projections.
- **`repository/`** stores PRNs, and the stale-PRN sweep's checkpoint on each ledger that holds them.
- **`routes/`** holds the HTTP endpoints.

## Gaps from the guide

Each gap quotes the rule in [`src/modules.md`](../modules.md) that it departs from.

- **`index.js` loads config.** The transition table imports the waste balances index, which loads the config module. So importing `index.js` validates config. The rule: `index.js` "holds the module's types, including the type of each port it provides, its constants and its pure rules."
- **The issued tonnage read** is a function in `index.js` that the reports module calls with the PRN repository, not a port. The rules: `index.js` "holds the module's types, including the type of each port it provides, its constants and its pure rules", and "A module uses another module's capability only through its port".
- **The PRN events plugin** is not made with `portAdapter`, and reads the reports and system logs repositories off each request. The rules: "Each adapter of a port is its own plugin, made with `portAdapter`", and "When the server starts, the adapter is built from its options and those dependencies alone."
- **The PRN events plugin builds the reports module's cancellation handler itself,** and the PRN routes and status changes build their own waste balance service from the ledger repository rather than reading the `wasteBalanceService` port. The rule: "A module uses another module's capability only through its port".
- **`test-support.js`** exports the MongoDB PRN repository and its collection name, and the MongoDB ledger checkpoints repository, for the tests outside the module that build a real repository or read the collection. The rule: "`test-support.js` holds the module's in-memory adapters, their plugins and its test builders."
- **The non-prod data reset deletes from the PRN and ledger checkpoint collections directly,** and a status history test in the registration and accreditation admin module reads it. The rule: a module's capability is used "only through its port, never through its adapter or its store".
- **Tests replace services built from the module's ports.** `routes/prn-tonnage.test.js` replaces the tonnage aggregation, and `application/run-reconcile-stale-prn-projections.test.js` replaces the sweep and the seed of its ledgers. The rule: "Tests replace a port, never anything built from it."

Imports from code that is not yet in a module, such as `#domain/organisations/`, are out of scope here until that code is fenced.
