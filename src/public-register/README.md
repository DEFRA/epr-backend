# Public register

This module generates the public register of reprocessors and exporters as a CSV and stores it for download. One admin route, `POST /v1/public-register/{year}/generate`, builds the register for a year and returns a pre-signed download URL.

Code outside the module imports from three entry points:

- **`index.js`** is the public interface: the type of the public register repository port. It loads no route, adapter or Hapi code.
- **`plugin.js`** holds the module's production plugins: the S3 adapter of the repository and the plugin that adds the generate route. Only code in `src/server`, `src/plugins` and `src/test` may import it.
- **`test-support.js`** holds the in-memory repository's plugin, and only a test may import it. The test server registers that plugin.

[`src/modules.md`](../modules.md) describes the shape every module takes.

Lint refuses any other import into the module, but it cannot see a JSDoc type import or a `vi.mock` path.

## Shape

- **`application/`** reads the organisations and reports, transforms them into register rows and writes the CSV.
- **`repository/`** holds the port, its S3 and in-memory adapters, and the contract tests the in-memory adapter passes.
- **`routes/`** holds the generate route.
- **`auditing.js`** records each generation in the system logs and the audit trail.

## Gaps from the guide

Each gap quotes the rule in [`src/modules.md`](../modules.md) that it departs from.

- **The S3 adapter plugin reads config itself** and is not made with `portAdapter`: it builds the S3 client from `config` and the bucket and URL expiry from the module's own config. The rule: "Each adapter of a port is its own plugin, made with `portAdapter`", and "An adapter never sees config or a feature flag."
- **The S3 adapter has no contract tests.** `repository/public-register.test.js` tests it directly, and only the in-memory adapter runs `port.contract.js`. The rule: "A module's contract tests run every adapter of each port it provides, from inside the module."
- **The in-memory adapter's plugin is not made with `portAdapter`.** It calls `registerDependency` itself. The rule: "Each adapter of a port is its own plugin, made with `portAdapter`."
- **The module imports the reports module's internals,** because reports is not a module yet: `#reports/application/report-compliance.js`, `#reports/application/reportable-registrations.js`, the `ReportsRepository` type from `#reports/repository/port.js` and the `CompliancePeriod` type from `#reports/domain/compliance-reporting-periods.js`. The rule: "A module uses another module's capability only through its port." Imports of unfenced code are out of scope until that code is fenced.
- **The transformer reads config when the module loads.** `application/public-register-transformer.js` sets its batch size from `publicRegister.batchSize` at the top of the file. The rule: "A route plugin takes its config as options," and "no route reads config itself."
- **The generate route's test replaces the auditing code with `vi.mock`.** `routes/generate/post.test.js` mocks `#public-register/auditing.js`, which is built on the system logs port. The rule: "Tests replace a port, never anything built from it."
