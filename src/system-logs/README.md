# System logs

This module stores the records of what was done to the service's data and who did it, and finds those records again. Other modules write a system log through the `systemLogsRepository` port, and service maintainers search them through `GET /v1/system-logs/search`.

Code outside the module imports from three entry points:

- **`index.js`** is the public interface: the system log types, the type of the repository port, and the sub-category and action that mark a summary log submission's system log. It loads no route, adapter or Hapi code.
- **`plugin.js`** holds the MongoDB adapter's plugin, which provides the repository, and the plugin that adds the search route. Only code in `src/server`, `src/plugins` and `src/test` may import it.
- **`test-support.js`** holds the in-memory repository, its plugin and the test builder, and only a test may import it. The test server registers the in-memory plugin.

[`src/modules.md`](../modules.md) describes the shape every module takes.

Lint refuses any other import into the module, but it cannot see a JSDoc type import or a `vi.mock` path.

## Shape

- **`domain/`** holds the sub-category and action of a summary log submission's system log, which the repository's summary log query matches. It imports nothing else from the module.
- **`repository/`** holds the port, its MongoDB and in-memory adapters, and the contract tests both adapters pass.
- **`routes/`** holds the search route.

## Gaps from the guide

- **The route plugin** declares `organisationsRepository`, a plugin name, while its handler reads the `organisationAdministrationRepository` port.
- **`test-support.js`** exports `createMongoSystemLogsRepository` for the MongoDB test in `src/non-prod-data-reset/`.
- **The code that writes a system log,** such as `recordSystemLog` and `SYSTEM_USER`, stays in `src/auditing/`, and the reports audit keeps its own copy of the system actor.
