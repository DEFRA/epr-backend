# Overseas site match decisions

This module keeps, for a time, a person's decision about which registration service site each 2026 overseas site is. The admin UI's overseas site matching page settles what its own rules can, and a service maintainer decides the rest. Each decision names the 2026 site by its organisation number, registration number and ORS ID, and lists the copies of the registration service site it is, one per application. Each copy is named by its application's year, the application's reference where it has one, and its site ID. An empty list means the site has no counterpart. A `null` counterpart means not decided yet: the site needs investigation, and the reason says what. A decision holds no copy of either site's details, such as its name or address.

The collection is temporary. Once the registration service has corrected its ORS IDs, nothing needs it, and the whole module goes, with its wiring and the `admin.overseas-site-match-decisions` scope.

Code outside the module imports from three entry points:

- **`index.js`** is the public interface: the type of the repository port. It loads no route, adapter or Hapi code.
- **`plugin.js`** holds the MongoDB adapter's plugin, which provides the repository, and the plugin that adds the routes. Only code in `src/server`, `src/plugins` and `src/test` may import it.
- **`test-support.js`** holds the in-memory repository plugin, which the test server registers. Only a test may import it.

[`src/modules.md`](../modules.md) describes the shape every module takes.

## Routes

Every route answers in [JSON:API 1.1](https://jsonapi.org/format/1.1/), as [the HTTP API design guide](../../.claude/skills/designing-http-apis/SKILL.md) says every new API does, and needs the `admin.overseas-site-match-decisions` scope, which only the two service maintainer tiers hold.

| Route                                                                                                              | Does                                                     |
| ------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------- |
| `GET /overseas-site-match-decisions`                                                                               | Lists every decision, by registration number then ORS ID |
| `POST /overseas-site-match-decisions`                                                                              | Creates the decision for a site that has none            |
| `GET /organisations/{organisationNumber}/registrations/{registrationNumber}/overseas-sites/{orsId}/match-decision` | Reads the decision for one 2026 site                     |
| `PATCH` on the same path                                                                                           | Changes the attributes it names                          |
| `DELETE` on the same path                                                                                          | Removes the site's decision                              |

A client creates a decision by sending the site's organisation number, registration number and ORS ID among its attributes. The server gives the decision its id, so a client that sends one gets a 403. A site with a decision already gets a 409, and the client changes that decision with a PATCH instead. A PATCH names `counterpart`, `reason` or both, and cannot change what names the site. A new `counterpart` is a new decision, so a PATCH that names it names `reason` too. Every create and change records who made it and when, so neither is a client's to send. An empty `reason` means the person gave none, and a PATCH clears a reason by sending an empty one. A `null` counterpart needs a reason that is not blank, on a create or a PATCH. A PATCH from `null` to copies decides the site later, and one from copies to `null` flags a decided site for investigation.

A request body must be `application/vnd.api+json` with no media type parameter but `profile`, and a client must accept that media type in the same form. The list is served whole, because there are a few hundred decisions at most. A decision's `counterpart` keeps the order it was recorded in. `routes/response.schema.js` declares each document a route answers with, and a failure is a JSON:API error document of the shape `jsonApiErrorsSchema` declares.

No two decisions choose the same copy. A create or a PATCH whose `counterpart` holds a copy another decision has chosen gets a 409 with code `counterpart-already-chosen`, and a site that already has a decision gets one with code `decision-exists`. Any number of decisions may choose no counterpart, or leave it `null`. The last change to a decision wins, with no check that the person saw the decision they changed.

## Shape

- **`domain/`** holds the rule for when two copies are one.
- **`repository/`** holds the port, its MongoDB and in-memory adapters, and the contract tests both adapters pass.
- **`routes/`** holds the routes, the resource they serve and the documents they declare. The JSON:API negotiation and error handling they share with other modules' routes is in `src/common/helpers/json-api.js`.
