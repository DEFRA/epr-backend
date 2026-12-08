# Forms submission data

This module holds the organisation, registration and accreditation submissions made through the Defra forms, and migrates them into organisations. It serves a submission by id, and a dev endpoint migrates one submission on demand.

Code outside the module imports from three entry points, and each lists its exports by name:

- **`index.js`** is the public interface: the types of the form submissions and file uploads ports, and the keys that match an accreditation to its registration. It loads no route, adapter or Hapi code.
- **`plugin.js`** holds the module's production plugins: the MongoDB adapter for the form submissions port, the S3 adapter for the file uploads port, the plugin that adds the module's routes, and the plugin that adds the apply routes. It also holds the module's other server-side wiring: the function that creates the form collections, the forms data migrator, which the migration runner runs, and the factories and answer readers the seed data builds submissions with. Only code in `src/server`, `src/plugins` and `src/test` may import it.
- **`test-support.js`** holds the in-memory adapters for both ports and their plugins, and only a test may import it. The test server registers both plugins.

[`src/modules.md`](../modules.md) describes the shape every module takes.

Lint refuses any other import into the module, but it cannot see a `vi.mock` path or a JSDoc type import.

## Shape

- **`repository/`** is the form submissions port and its MongoDB and in-memory adapters.
- **`file-uploads/`** is the file uploads port and its S3 and in-memory adapters. The S3 adapter fetches the files operators uploaded with their forms from the Forms Submission API, and stores them in S3.
- **`organisation/`**, **`registration/`** and **`accreditation/`** turn each kind of submission into an organisation's parts, using the parsers in **`parsing-common/`**. The fixes in **`overrides/`** correct data quality problems in particular submissions, as configured.
- **`migration/`** works out which submissions are new and writes them into organisations.
- **`routes/`** holds the endpoint that serves a submission by id, and the dev endpoint that migrates one.
- **`apply/`** holds the `/v1/apply` routes that receive the forms' submissions, the collections they write to, and the form field and Notify template constants they use.
- **`auditing/`** records the migration's changes in the audit log.
- **`submission-keys.js`** holds the keys that match an accreditation to its registration, which `index.js` exports. **`link-form-submissions.js`** links registrations and accreditations to their organisations and to each other, **`data-migration-config.js`** reads the configured overrides, and **`types.js`** holds the migration's types.

## Gaps from the guide

Each gap quotes the rule in [`src/modules.md`](../modules.md) that it departs from.

- **The apply routes plugin** is registered beside `moduleRoutePlugins`, not through it, so the legacy apply-routes server, which registers no module route plugins, still serves `/v1/apply` until the apply routes write through the form submissions port and the legacy server goes. The rule: "Every module's route plugin is registered through `moduleRoutePlugins`".
- **The apply routes write to their collections directly,** through the database on the request, with no port. They write the organisation, registration and accreditation collections, and take each new organisation's id from the counters collection. The MongoDB plugin creates those collections with the `createFormCollections` that the server setup passes it. The rule: a module owns "the ports for its data and every adapter of each".
- **The MongoDB adapter of the form submissions port** is not made with `portAdapter`, because it needs the organisation administration port, and the plugin that provides that port is named `organisationsRepository`. The dev migrate route waits for that plugin by the same name. The rules: "Each adapter of a port is its own plugin, made with `portAdapter`", and "A plugin names the ports it needs."
- **The migration reads config itself.** `data-migration-config.js` reads the submission overrides and the system references that must match an organisation id, and `migration/migration-delta-calculator.js` reads which test organisations and accreditations to skip. The rule: "The server setup makes the decisions. It picks the adapter, reads the config and feature flags".
- **The organisation apply route reads config through a helper.** `getRegulatorEmail` in `apply/extract-answers.js` reads the regulator's email from config. The rule: "The server setup reads the config and passes the plugin plain values, and `register` uses them to build or choose its routes, so no route reads config itself."
- **The seed data and the non-prod data reset use the submission collections directly.** The seed data in `src/server/seed/` inserts submissions into the organisation, registration and accreditation collections, and the data reset deletes from them. The rule: a module's capability is used "only through its port, never through its adapter or its store".
- **The S3 adapter of the file uploads port** runs no contract tests, and only the in-memory adapter runs them. The rule: "A module's contract tests run every adapter of each port it provides."
- **Tests replace services built from the module's ports.** `migration/migration-orchestrator.test.js` replaces the steps the migration runs, such as working out which submissions are new, writing them into organisations and copying the files operators uploaded. The rule: "Tests replace a port, never anything built from it."

Imports from code that is not yet in a module, such as `#domain/organisations/` or `#repositories/organisations/`, are out of scope here until that code is fenced.
