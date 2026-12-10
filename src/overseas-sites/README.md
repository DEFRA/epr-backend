# Overseas sites

This module stores the overseas reprocessing sites that exporters send waste to, and imports them from ORS spreadsheets. Its routes serve the admin UI, apart from the callback the CDP uploader makes when an ORS spreadsheet has uploaded.

Code outside the module imports from three entry points, and each lists its exports by name:

- **`index.js`** is the public interface: the overseas site types, the types of the overseas sites and ORS imports repository ports, the type of the executor that sends ORS import commands, the commands themselves, the approval rule, and the read of the applications the registration service holds for a registration. It loads no route, adapter or Hapi code.
- **`plugin.js`** holds the module's production plugins: the overseas sites routes and the MongoDB adapters of both repositories. It also exports the ORS import command handlers that the queue consumer runs. Only code in `src/server`, `src/plugins` and `src/test` may import it.
- **`test-support.js`** holds what tests need: the in-memory overseas sites repository, the plugins of both in-memory repositories and the overseas site builder. Only a test may import it. The test server registers those plugins.

[`src/modules.md`](../modules.md) describes the shape every module takes.

Lint refuses any other import into the module, but it cannot see a `vi.mock` path or a JSDoc type import.

## Shape

- **`domain/`** holds the ORS import statuses and the approval rule.
- **`application/`** processes an ORS import.
- **`parsers/`** reads an ORS spreadsheet.
- **`repository/`** stores overseas sites, and **`imports/`** stores ORS imports and holds the commands that run them: the type of the executor that sends them, and their handlers.
- **`routes/`** holds the HTTP endpoints.
- **`registration-service-applications.js`** is the client for the registration service's list of overseas site applications, which one admin route serves.
- **`auditing.js`** records changes to overseas sites in the system logs and the audit trail.
- **`metrics/`** counts ORS imports.

## Gaps from the guide

Each gap quotes the rule in [`src/modules.md`](../modules.md) that it departs from.

- **The map from ORS id to overseas site** lives in the organisation document, and the ORS import writes it through the organisation administration port's `replaceRegistrationOverseasSites`. The rule: "A module's boundary follows which service owns its data in the end."
- **The ORS imports repository** has no contract tests. The rule: "A module's contract tests run every adapter of each port it provides."
- **The ORS import command executor** is a plugin in `src/adapters/` that reads its own config and puts a worker on each request, and the worker is not a key in `ServerApp`. The routes plugin waits for it by its plugin name. The rule: "Each adapter of a port is its own plugin, made with `portAdapter`", and "An adapter never sees config or a feature flag."
- **The registration service client** sits inside the module, and one admin route calls it directly, not through a port adapter. The rule: a module owns "the ports for its data and every adapter of each", and "The server setup makes the decisions."
- **`test-support.js`** exports `createMongoOverseasSitesRepository` for the tests outside the module that build a real repository. The rule: "`test-support.js` holds the module's in-memory adapters, their plugins and its test builders."
- **The queue consumer** in `src/server/` builds the ORS import handlers' dependencies itself, so it knows which ports the module's handlers use. The rule: a command handler that needs another module's data "declares the port as a dependency".
- **The import route reads config through a shared helper.** `routes/post-import.js` builds the upload callback URL with `uploadCallbackUrl`, which reads the service's base URL and the callback signing key from config. The rule: "The server setup reads the config and passes the plugin plain values, and `register` uses them to build or choose its routes, so no route reads config itself."
- **The non-prod data reset and a test fixture use the overseas sites collection directly.** The data reset deletes from it, and `.vite/fixtures/organisation-read-mongo.js` empties it and inserts sites into it. The rule: a module's capability is used "only through its port, never through its adapter or its store".
- **The uploads code outside the module knows about ORS imports.** `orsImportUploadPath` sits in `src/domain/uploads/upload-locations.js`, and the uploads adapter builds the ORS upload path and reads the ORS bucket from config itself, apart from the value the routes plugin is given. The rule: "A module owns everything that serves its responsibility."
- **Tests replace services built from the module's ports.** `application/process-import.test.js` replaces `process-import-file.js`, `imports/worker/ors-import-commands.test.js` replaces `process-import.js` and the metrics, and `src/server/queue-consumer/queue-consumer.plugin.test.js` replaces the module's command handlers. The rule: "Tests replace a port, never anything built from it."

Imports from code that is not yet in a module, such as `#domain/organisations/` or summary logs' spreadsheet parser, are out of scope here until that code is fenced.
