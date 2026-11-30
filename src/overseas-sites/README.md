# Overseas sites

This module stores the overseas reprocessing sites that exporters send waste to, and imports them from ORS spreadsheets. Its routes serve the admin UI, apart from the callback the CDP uploader makes when an ORS spreadsheet has uploaded.

Code outside the module imports from three entry points, and each lists its exports by name:

- **`index.js`** is the public interface: the overseas site types, the types of the overseas sites and ORS imports repository ports, the type of the executor that sends ORS import commands, the commands themselves and the approval rule. It loads no route, adapter or Hapi code.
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

- **The ORS import** writes each registration's site map through the organisation administration port's `replaceRegistrationOverseasSites`, so a port outside the module carries registrations alongside organisation data.
- **The admin list** reads its sites through the organisation read model, not through the module's own port, though ADR 0061 says a module controls its own data.
- **The ORS imports repository** has no contract tests across its two adapters.
- **The ORS import command executor** is a request decoration in `src/adapters/`, not a port adapter, and the routes plugin waits for it by its plugin name.
- **The registration service client** sits inside the module and is called directly by one admin route, not through a port adapter.
- **The ORS spreadsheet parser** and the import's file processing import summary logs' parser from `src/adapters/`.
- **`test-support.js`** exports `createMongoOverseasSitesRepository` for the tests outside the module that build a real repository.
- **The module imports** the command handler type and the permanent error class from `src/server/`.
- **The queue consumer** in `src/server/` builds the ORS import handlers' dependencies itself, so it knows which ports the module's handlers use.
- **The non-prod data reset** deletes from the overseas sites collection directly.
- **The ORS import's tests** replace the services built from its ports, not the ports.
