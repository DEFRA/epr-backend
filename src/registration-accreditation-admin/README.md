# Registration and accreditation admin

This module holds the admin routes that change or serve a registration or accreditation by its database id, including one that has no number yet. They belong to the registration and accreditation context, which is leaving epr-backend. Deleting this module removes those routes, and the repository functions only they use, and nothing else.

The routes keep their paths:

- The registration and accreditation `status-history` routes, which make status changes.
- The overseas sites of a registration or accreditation, addressed by id.

Organisations stay in epr-backend, so the routes that read or write an organisation as a whole are in the [organisations module](../organisations/README.md), not this one.

[`src/modules.md`](../modules.md) describes the shape every module takes, and [Gaps from the guide](#gaps-from-the-guide) lists where this one departs from it. Lint refuses an import of anything but the module's entry points:

- **`index.js`** holds the repository's type.
- **`plugin.js`** holds the route plugin and the repository's MongoDB adapter.
- **`test-support.js`** holds the repository's in-memory adapter and its MongoDB factory, and only a test may import it.

Lint cannot see a JSDoc `@import`, so it lets one through.

## Shape

The routes read and write organisations through the administration port, which the context's data tooling also uses. The module holds only what no other user of that port needs:

- **`routes/`** holds the routes.
- **`repository/`** holds the checks that a registration or accreditation number is not already in use, which the routes make before they grant one.
- **`find-accreditation-by-id.js`** finds an accreditation through the administration port.
- **`resolve-overseas-site-details.js`** looks up a registration's overseas sites through the overseas sites port.

## Gaps from the guide

Each gap quotes the rule in [`src/modules.md`](../modules.md) that it departs from.

- **The routes write through another port.** The status history routes save a registration's or accreditation's new status with `replace` on `organisationAdministrationRepository`, which replaces the whole organisation. The module's own port only checks whether a number is in use. The rules: a module owns "the ports for its data", and "A port doesn't mix registrations or accreditations with other data."
- **The MongoDB adapter queries the organisations collection directly,** by the name it imports from the organisations repository's MongoDB adapter. The rule: a module's capability is used "only through its port, never through its adapter or its store".
- **The route plugin names a plugin, not a port.** It declares `organisationsRepository`, while its handlers read the `organisationAdministrationRepository` port which that plugin provides. The rule: "A plugin names the ports it needs."
- **The in-memory adapter's plugin is not made with `portAdapter`,** because it needs the organisation administration port, and the plugin that provides that port is named `organisationsRepository`. The rule: "Each adapter of a port is its own plugin, made with `portAdapter`".
- **`test-support.js` exports a MongoDB factory,** `createRegistrationAccreditationAdminRepository`, for the shared test fixture that runs a server over a real database. The rule: "`test-support.js` holds the module's in-memory adapters, their plugins and its test builders, for other code's tests."

Imports of domain types, rules and schemas from code that is not yet in a module, such as `#domain/organisations/`, are out of scope here until that code is fenced.
