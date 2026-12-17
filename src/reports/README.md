# Reports

This module holds the periodic reports that operators submit for each registration and accreditation. It works out the reporting periods and which of them a report is required for, stores the reports, and serves them through the report routes under each registration and accreditation.

Code outside the module imports from three entry points, and each lists its exports by name:

- **`index.js`** is the public interface: the report and period types, the cadence and period rules, the type of the reports repository port, and the functions other modules call, such as the report service, the compliance read and the handlers for summary log uploads and PRN cancellations. It loads no route or adapter code.
- **`plugin.js`** holds the module's production plugins: the report routes and the MongoDB adapter of the reports repository. Only code in `src/server`, `src/plugins` and `src/test` may import it.
- **`test-support.js`** holds what tests need: the in-memory repository and its plugin, the MongoDB repository factory, and the report builders. Only a test may import it. The test server registers the in-memory repository's plugin.

[`src/modules.md`](../modules.md) describes the shape every module takes.

Lint refuses any other import into the module, but it cannot see a `vi.mock` path or a JSDoc type import.

## Shape

- **`domain/`** holds the report rules: cadences, reporting periods, which periods a registration must report, report statuses and their transitions, and the aggregation of waste records into a report's figures.
- **`application/`** creates, submits and resubmits reports, reads their compliance, and flags reports stale when a summary log or a PRN changes under them.
- **`repository/`** stores reports. It holds the port, its MongoDB and in-memory adapters, and the contract tests both adapters pass.
- **`routes/`** holds the HTTP endpoints.
- **`report-builders-test-helpers.js`** builds draft, submitted and unsubmitted reports for tests.

## Gaps from the guide

Each gap quotes the rule in [`src/modules.md`](../modules.md) that it departs from.

- **`index.js` loads Hapi, config, the logger and the auditing client.** The completeness checks and the staleness rules throw Boom errors. The two event handlers load `application/audit.js`, which pulls in `#auditing/helpers.js`, and that loads the config module, the logger and `@defra/cdp-auditing`. The compliance read loads the report calendar, which reads a feature flag from config. So importing `index.js` validates config and sets up logging. The rule: `index.js` "loads no route, adapter or Hapi code."
- **Other modules build the module's services themselves.** The summary logs module builds the report service and the summary log upload handler from `index.js`, and the PRN module builds the cancellation handler. The public register calls `generateReportCompliance` with the reports repository it was given, and market insights calls `groupByRegistration` and `reportableRegistrations`. The rule: "A module uses another module's capability only through its port."
- **The adapter plugins are not made with `portAdapter`.** The MongoDB adapter and the in-memory adapter each call `registerDependency` themselves. The rule: "Each adapter of a port is its own plugin, made with `portAdapter`."
- **The routes and the report calendar read config and feature flags themselves.** The report creation route and the report detail route each read a config value off the request, and the calendar reads a feature flag from the config module. The rules: "A route plugin takes its config as options," and "no route reads config itself."
- **`test-support.js`** exports the MongoDB repository factory, its collection accessor and its plugin, for the integration tests outside the module that build a real repository. The rule: "`test-support.js` holds the module's in-memory adapters, their plugins and its test builders."
- **Reports and summary logs depend on each other.** `application/resubmission-reasons.js` imports `#summary-logs/application/periods-requiring-resubmission.js`, which imports `#reports/index.js`. There is no cycle today, because `index.js` does not reach `resubmission-reasons.js`. Exporting it from `index.js` would make one. The code that decides which periods need resubmission serves reports, and it may belong here.
- **Tests replace the audit code with `vi.mock`.** The route and application tests mock `application/audit.js`, which is built on the system logs port. The rule: "Tests replace a port, never anything built from it."

Imports from code that is not yet in a module, such as `#domain/organisations/`, the summary logs module or the waste balances module, are out of scope here until that code is fenced.
