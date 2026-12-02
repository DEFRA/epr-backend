# Overseas site investigation flags

This module keeps, for a time, a service maintainer's note that a 2026 overseas site needs investigating. On the admin UI's page for deciding overseas site matches, a service maintainer can skip a site they cannot decide and flag it, with a note, so the team sees it needs looking into. Each flag names the 2026 site by its organisation number, registration number and ORS ID. A flag holds no copy of the site's details, such as its name or address.

The collection is temporary. It goes with [the overseas site match decisions module](../overseas-site-match-decisions/README.md), with its wiring, once the registration service has corrected its ORS IDs.

Code outside the module imports from three entry points:

- **`index.js`** is the public interface: the type of the repository port. It loads no route, adapter or Hapi code.
- **`plugin.js`** holds the MongoDB adapter's plugin, which provides the repository, and the plugin that adds the routes. Only code in `src/server`, `src/plugins` and `src/test` may import it.
- **`test-support.js`** holds the in-memory repository plugin, which the test server registers. Only a test may import it.

[`src/modules.md`](../modules.md) describes the shape every module takes.

## Routes

Every route answers in [JSON:API 1.1](https://jsonapi.org/format/1.1/), as [the HTTP API design guide](../../.claude/skills/designing-http-apis/SKILL.md) says every new API does, and needs the `admin.overseas-site-match-decisions` scope, the same people who decide matches.

| Route                                                                                                                     | Does                                                 |
| ------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| `GET /overseas-site-investigation-flags`                                                                                  | Lists every flag, by registration number then ORS ID |
| `POST /overseas-site-investigation-flags`                                                                                 | Flags a site that has no flag                        |
| `DELETE /organisations/{organisationNumber}/registrations/{registrationNumber}/overseas-sites/{orsId}/investigation-flag` | Removes the site's flag                              |

A client flags a site by sending the site's organisation number, registration number and ORS ID, and a `note` that is not empty, among its attributes. The server gives the flag its id, so a client that sends one gets a 403. The server records who flagged the site and when, so a client that sends `flaggedBy` or `flaggedAt` gets a 403 too. A site with a flag already gets a 409 with code `flag-exists`, and removing a flag the site does not have gets a 404 with code `no-flag`. A flag cannot be changed: remove it and flag the site again.

A request body must be `application/vnd.api+json` with no media type parameter but `profile`, and a client must accept that media type in the same form. The list is served whole, because there are a few hundred flags at most. `routes/response.schema.js` declares each document a route answers with, and a failure is a JSON:API error document of the shape `jsonApiErrorsSchema` declares.

## Shape

- **`repository/`** holds the port, its MongoDB and in-memory adapters, and the contract tests both adapters pass.
- **`routes/`** holds the routes, the resource they serve, the documents they declare and the JSON:API error handling for this module's routes. The JSON:API handling is a copy of the match decisions module's, which its module boundary keeps private.
