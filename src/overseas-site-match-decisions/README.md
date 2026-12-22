# Overseas site match decisions

This module keeps, for a time, a person's decision about which registration service site each 2026 overseas site is, and has the registration service correct one registration's ORS IDs at a time, recording on each site what that did. The admin UI's overseas site matching page settles what its own rules can, and a service maintainer decides the rest. Each decision names the 2026 site by its organisation number, registration number and ORS ID, and lists the copies of the registration service site it is, one per application. Each copy is named by its application's year, the application's reference where it has one, and its site ID. An empty list means the site has no counterpart. A `null` counterpart means not decided yet: the site needs investigation, and the reason says what. A decision holds no copy of either site's details, such as its name or address.

A site's record may also hold an `application`, which says what the latest request to apply its registration's ORS ID changes did to it, and `earlierApplications`, which says what the requests before it did, oldest first. A site no person decided, such as one the admin UI paired by its own rules, has a record with an `application` and no decision.

The collection is temporary. Once the registration service has corrected its ORS IDs, nothing needs it, and the whole module goes, with its wiring and the `admin.overseas-site-match-decisions` scope.

Code outside the module imports from three entry points:

- **`index.js`** is the public interface: the type of the repository port. It loads no route, adapter or Hapi code.
- **`plugin.js`** holds the MongoDB adapter's plugin, which provides the repository, and the plugin that adds the routes. Only code in `src/server`, `src/plugins` and `src/test` may import it.
- **`test-support.js`** holds the in-memory repository plugin, which the test server registers. Only a test may import it.

[`src/modules.md`](../modules.md) describes the shape every module takes.

## Routes

Every route answers in [JSON:API 1.1](https://jsonapi.org/format/1.1/), as [the HTTP API design guide](../../.claude/skills/designing-http-apis/SKILL.md) says every new API does, and needs the `admin.overseas-site-match-decisions` scope, which only the two service maintainer tiers hold.

| Route                                                                                                              | Does                                                          |
| ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------- |
| `GET /overseas-site-match-decisions`                                                                               | Lists every site's record, by registration number then ORS ID |
| `POST /overseas-site-match-decisions`                                                                              | Creates the decision for a site that has none                 |
| `GET /organisations/{organisationNumber}/registrations/{registrationNumber}/overseas-sites/{orsId}/match-decision` | Reads the decision for one 2026 site                          |
| `PATCH` on the same path                                                                                           | Changes the attributes it names                               |
| `DELETE` on the same path                                                                                          | Removes the site's decision                                   |
| `POST /ors-id-corrections`                                                                                         | Has the registration service correct a registration           |
| `POST /ors-id-correction-previews`                                                                                 | Asks what a correction would change, keeping nothing          |

A client creates a decision by sending the site's organisation number, registration number and ORS ID among its attributes. The server gives the decision its id, so a client that sends one gets a 403. A site with a decision already gets a 409, and the client changes that decision with a PATCH instead. A PATCH names `counterpart`, `reason` or both, and cannot change what names the site. A new `counterpart` is a new decision, so a PATCH that names it names `reason` too. Every create and change records who made it and when, so neither is a client's to send. An empty `reason` means the person gave none, and a PATCH clears a reason by sending an empty one. A `null` counterpart needs a reason that is not blank, on a create or a PATCH. A PATCH from `null` to copies decides the site later, and one from copies to `null` flags a decided site for investigation.

A request body must be `application/vnd.api+json` with no media type parameter but `profile`, and a client must accept that media type in the same form. The list is served whole, because there are a few hundred decisions at most. A decision's `counterpart` keeps the order it was recorded in. `routes/response.schema.js` declares each document a route answers with, and a failure is a JSON:API error document of the shape `jsonApiErrorsSchema` declares.

No two decisions choose the same copy. A create or a PATCH whose `counterpart` holds a copy another decision has chosen gets a 409 with code `counterpart-already-chosen`, and a site that already has a decision gets one with code `decision-exists`. Any number of decisions may choose no counterpart, or leave it `null`. The last change to a decision wins, with no check that the person saw the decision they changed.

## Applying a registration's ORS ID changes

The admin UI builds each registration's changes from the decisions and its own pairings, previews them, then applies them, one registration at a time. It sends the registration's organisation number and registration number, and one change for each registration service copy of a site whose ORS ID changes, under the type `orsIdCorrections`, or `orsIdCorrectionPreviews` for a preview. A change gives the copy, the ORS ID it has now as the change list read it, and its new ORS ID, which is three digits, or `null` to give the copy a new one. Only a person can apply, because the registration service records who did.

The route turns the changes into pairs, each from an ORS ID a copy has to the ORS ID it is to have, sends each pair once, and leaves out a change to the ORS ID a copy already has. A change to a copy with no ORS ID gets a 422 with code `copy-has-no-ors-id`, and changes that leave nothing to change get a 422 with code `nothing-to-change`. Clashes between the changes are the decisions' business, and the registration service refuses any that reach it.

**epr-backend picks each new ORS ID and sends it.** The registration service would pick one itself, but it can give a copy back the ORS ID it is giving up, and it does not know the 2026 sites that only re-ex holds. So the routes first ask it, with a dry run, which new ORS ID it would give, which is above every one it holds apart from those the changes move. They then pick that one, or a higher one where it is not also above every ORS ID the changes move, every 2026 ORS ID re-ex holds for the registration, and every one that earlier requests on record moved, picked or gave. Each copy that gives up a different ORS ID gets a different new one. A preview picks in the same way, so it shows the ORS ID an apply would send, except for changes already pending, which are sent again with the ORS ID first picked. Changes that need a new ORS ID when none is left up to 999 get a 422 with code `no-new-ors-id-left`. If the dry run is refused or fails, nothing has been sent, so nothing is recorded.

Each change is recorded on the site whose 2026 ORS ID its copy takes, or, for a `null` new ORS ID, the site whose ORS ID it gives up. Before the request goes out, each of those sites' records holds a pending `application` with the request's ID, the moves of its copies, with each new ORS ID as `picked`, and who applied them and when. Once the registration service answers, each becomes `applied`, with the pairs that moved its copies. A refusal of a new request makes each `refused`, with the problems the registration service named, and answers 422 with code `registration-service-refused`. Any other failure answers 502 and leaves each pending, because a request that fails may still have been applied. Without the registration service's credentials configured, the routes answer 503.

The same changes sent while their sites are pending send the pending request again, request ID, picked ORS IDs and all, in the name of whoever first sent it. The registration service gives what it did with that request the first time, or applies it now. A refusal of a request sent again leaves the sites pending, in case the first sending was applied. The exception is a refusal because another site has taken a picked ORS ID. That request can never be applied, so its sites become `refused`, and the same changes sent after that pick again. A pending request is not sent again once a later one has replaced it on any of its sites. Any other changes go as a new request.

An apply answers 200 with the records it has just written, by ORS ID, each with its own address. The registration service's warnings, the ORS IDs it released and the applications it changed are not kept, so they come in the document's `meta` with the request's ID. A preview is not kept either, so it answers 200 with a resource that has no address.

## The registration service's endpoint

`registration-service-ors-ids.js` calls the endpoint RA-867 describes. It is the one source file that changes when that endpoint changes, along with its tests and the stand-in the route tests serve. It names the person in the `x-cdp-user-id` and `x-cdp-user-name` headers, which the request's signature covers. A problem of `concurrent_change` is not a refusal, because the registration service asks for the request to be sent again. A 503 is a refusal only when its problem is `alignment_unavailable`, which says the registration service is not set up to correct ORS IDs. A 409 can name a broken rule of the domain model in place of a list of problems, and the rule then stands as its one problem.

## Shape

- **`domain/`** holds the rule for when two copies are one.
- **`repository/`** holds the port, its MongoDB and in-memory adapters, and the contract tests both adapters pass.
- **`routes/`** holds the routes, the resource they serve and the documents they declare.
- **`registration-service-ors-ids.js`** is the client for the registration service's endpoint. The JSON:API negotiation and error handling they share with other modules' routes is in `src/common/helpers/json-api.js`.
