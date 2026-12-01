# Overseas site match decisions

This module keeps, for a time, a person's decision about which registration service site each 2026 overseas site is. The admin UI's overseas site matching page settles what its own rules can, and a service maintainer decides the rest. Each decision names the 2026 site by its registration number and ORS ID, and lists the copies of the registration service site it is, one per application. An empty list means the site has no counterpart. The decision keeps the details of both sides as the person saw them, so the page can tell when either has changed since.

The collection is temporary. Once the registration service has corrected its ORS IDs, nothing needs it, and the whole module goes, with its wiring and the `admin.overseas-site-match-decisions` scope.

Code outside the module imports from three entry points:

- **`index.js`** is the public interface: the type of the repository port. It loads no route, adapter or Hapi code.
- **`plugin.js`** holds the MongoDB adapter's plugin, which provides the repository, and the plugin that adds the routes. Only code in `src/server`, `src/plugins` and `src/test` may import it.
- **`test-support.js`** holds the in-memory repository, its plugin and the test builder, and only a test may import it. The test server registers the in-memory plugin.

[`src/modules.md`](../modules.md) describes the shape every module takes.

## Routes

Every route answers in [JSON:API 1.1](https://jsonapi.org/format/1.1/), as [the HTTP API design guide](../../.claude/skills/designing-http-apis/SKILL.md) says every new API does, and needs the `admin.overseas-site-match-decisions` scope, which only the two service maintainer tiers hold.

| Route                                                                | Does                                                     |
| -------------------------------------------------------------------- | -------------------------------------------------------- |
| `GET /overseas-site-match-decisions`                                 | Lists every decision, by registration number then ORS ID |
| `GET /overseas-site-match-decisions/{registrationNumber}/{orsId}`    | Reads the decision for one 2026 site                     |
| `PUT /overseas-site-match-decisions/{registrationNumber}/{orsId}`    | Records a decision for the site, replacing any it had    |
| `DELETE /overseas-site-match-decisions/{registrationNumber}/{orsId}` | Removes the site's decision                              |

The list is served whole, because there are a few hundred decisions at most. A failure is a JSON:API error document.

## Shape

- **`repository/`** holds the port, its MongoDB and in-memory adapters, and the contract tests both adapters pass.
- **`routes/`** holds the routes, the resource they serve and the JSON:API error handling for this module's routes.
