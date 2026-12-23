# Waste balances

This module keeps the waste balance ledger of each registration and accreditation in each year. It classifies waste records against the ledger, credits tonnage to it from submitted summary logs, decides whether a PRN can draw on its balance, transfers tonnage between its pools, and serves the balances and the ledger through the waste balance routes.

Code outside the module imports from three entry points, and each lists its exports by name:

- **`index.js`** is the public interface. It holds the ledger's types, its identity and its event kinds and pools, the type of the ledger repository port and of the waste balance service, and the rules over them. Those rules include the waste balance classification, the PRN commands, the transfers between pools, the pool balances and the credited tonnage. It also holds the functions other modules call, such as the waste balance service factory and the latest submitted summary log of a ledger.
- **`plugin.js`** holds the module's production plugins: the waste balance routes, the MongoDB adapter of the ledger repository, and the waste balance service built over it. Only code in `src/server`, `src/plugins` and `src/test` may import it.
- **`test-support.js`** holds what tests need: the in-memory ledger repository and its plugin, the in-memory waste balance service plugin, and the ledger event builders, with the production code its gap below lists. Only a test may import it. The test server registers the in-memory plugins.

[`src/modules.md`](../modules.md) describes the shape every module takes.

Lint refuses any other import into the module, but it cannot see a `vi.mock` path or a JSDoc type import.

## Shape

- **`domain/`** holds the rules: the classification of a waste record for the balance, the PRN commands and the reasons they are refused, the transfers between pools and the reasons they are refused, the pool balances, the closing balance and the credited tonnage of each month.
- **`application/`** holds the waste balance service, the ledger reads, the commit of a transfer between pools and its metric, the reclassification of waste records, the December credit total, and the credited tonnage report.
- **`repository/`** stores the ledger. It holds the port, its schema, its MongoDB and in-memory adapters, the contract tests both adapters pass, and the ledger event builders.
- **`routes/`** holds the HTTP endpoints.

## Gaps from the guide

Each gap quotes the rule in [`src/modules.md`](../modules.md) that it departs from.

- **`index.js` loads config.** The waste balance service audits through `application/audit.js`, which pulls in `#auditing/helpers.js`, and that loads the config module. The read model accreditations import `parse-test-organisations.js`, which reads the `testOrganisations` setting when it loads. The ledger schema's year rule reads the `openNextYear` setting. So importing `index.js` validates config. The rule: `index.js` "holds the module's types, including the type of each port it provides, its constants and its pure rules."
- **The module reads config itself.** The test organisation numbers come from the config module at import time. The rule: "A route plugin takes its config as options."
- **Other modules build the waste balance service themselves.** The PRN module's routes and application call `createWasteBalanceService` with the ledger repository they were given, rather than reading the `wasteBalanceService` port. The rule: "A module uses another module's capability only through its port."
- **`index.js` exports the ledger collection's name.** Integration tests outside the module use it to read the ledger's store. The rule: a module uses another module's capability "never through its adapter or its store."
- **The adapter plugins are not made with `portAdapter`.** The MongoDB and in-memory adapters of the ledger repository, and the two waste balance service plugins, each call `registerDependency` themselves. The in-memory waste balance service plugin reads the ledger repository from `server.app` and declares no dependency on it. The rule: "Each adapter of a port is its own plugin, made with `portAdapter`."
- **`test-support.js` exports production code.** It exports the MongoDB ledger repository factory and the two MongoDB plugins, for the tests outside the module that run over a real database. It also exports `readLedger` and the credited tonnage report, for tests that check their figures against them. The rule: "`test-support.js` holds the module's in-memory adapters, their plugins and its test builders."
- **Waste balances and the PRN module depend on each other.** `application/read-ledger.js` imports the PRN module's map from ledger event kind to PRN status, and the PRN transition table imports this module's commands and ledger schema. There is no cycle between files today, because `index.js` does not reach `read-ledger.js`. Exporting it from `index.js` would make one.
- **Waste balances and waste records depend on each other.** The classification and the credited tonnage import waste records' `index.js`, and waste records' row state reader works from the latest submitted summary log. The reader takes `latestSubmittedSummaryLog` from its caller rather than importing it, because an import would make a cycle between files.

Imports from code that is not yet in a module, such as `#domain/organisations/` and the ledger response schema in `#routes/v1/organisations/registrations/`, are out of scope here until that code is fenced.
