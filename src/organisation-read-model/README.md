# Organisation read model

This module serves organisations, their registrations and their accreditations in the shape [ADR 0052](https://github.com/DEFRA/epr-re-ex-service/blob/main/docs/architecture/decisions/0052-organisation-read-model.md) defines. A caller never learns where the data came from.

Code outside the module imports from three entry points, and each lists its exports by name:

- **`index.js`** is the public interface: the read model's types, its pure rules and what a caller needs to know about the stores it reads. It loads no route, adapter or Hapi code.
- **`plugin.js`** holds the MongoDB adapters' plugins, which provide the read repository and the external accreditations repository, and the plugin for the dev routes. Only code in `src/server`, `src/plugins` and `src/test` may import it.
- **`test-support.js`** holds the in-memory repositories, their plugins and the test builders. Only a test may import it. The test server registers the in-memory plugins, the external accreditations one only with dev endpoints on.

[`src/modules.md`](../modules.md) describes the shape every module takes.

Lint refuses any other import into the module, but it cannot see a JSDoc type import or a `vi.mock` path.

## Shape

- **`domain/`** holds the read model's types and the rules over them, including the JSON:API identifiers other resources use to refer to a registration or an accreditation. Its production code imports nothing else from the module.
- **`repository/`** reads re-ex's own store and the accreditations held outside re-ex, from Reg Accred or the external accreditations collection, and merges them into the read model.
- **`external-accreditations/`** names the external accreditations collection, which stands in for Reg Accred where it is not called, and stores accreditations in it. The reader in `repository/` reads the collection by that name.
- **`routes/`** holds the dev route that stores an external accreditation.

## Gaps from the guide

- **The external accreditations store writes accreditations,** and the guide puts code that changes only accreditations in a module of its own. The store sits here because it stands in for Reg Accred, and only the read model reads it.
- **The dev routes plugin** declares the external accreditations repository by calling `server.dependency` with dev endpoints on, rather than in Hapi's `dependencies` field. Production registers that adapter only with dev endpoints on, so a static dependency would stop the server starting with them off.
- **The reader goes round the external accreditations port.** The read repository queries the collection by name, because the port offers only `upsert`. In production the two meet in the collection. On the test server they are separate in-memory stores, so an accreditation stored through the dev route never reaches the read model. In production, the collection's indexes exist only with dev endpoints on, because only then does the adapter's plugin start. The fix is for the port to offer the read the reader needs, which registers the adapter on every server.
- **The read repository reads config through a shared helper.** `fetchJson` in `src/common/helpers/fetch-json.js` reads the tracing header's name from config on each call to Reg Accred. The rule: "An adapter never sees config or a feature flag."
- **`test-support.js`** exports the MongoDB factories `createMongoOrganisationReadRepository` and `createMongoExternalAccreditationsRepository`, for the tests outside the module that build a repository over a real database.
- **`index.js`** exports the external accreditations collection's name, because the non-prod data reset and the real-database tests empty the collection by name rather than through the port.
