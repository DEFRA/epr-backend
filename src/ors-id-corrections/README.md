# ORS ID corrections

This module has the registration service correct the ORS IDs of one registration's overseas sites at a time, and keeps, for a time, a record of each registration whose changes it has sent. The admin UI builds each registration's changes from the overseas site match decisions, previews them, then applies them, one registration at a time. The record lets it see which registrations are done, so a run that stops part way resumes without sending any registration's changes twice.

A correction names the registration by its organisation number and registration number, and lists one change for each registration service copy of a site whose ORS ID changes. A copy is named by its application's year, the application's reference where it has one, and its site ID, because a site ID is unique only within one application. A change gives the ORS ID the copy has now, as the change list read it, and its new ORS ID, which is three digits, or `null` to have the registration service give the copy a new one.

The collection is temporary. Once the registration service has corrected its ORS IDs in production, nothing needs it, and the whole module goes, with its wiring.

Code outside the module imports from three entry points:

- **`index.js`** is the public interface: the type of the repository port. It loads no route, adapter or Hapi code.
- **`plugin.js`** holds the MongoDB adapter's plugin, which provides the repository, and the plugin that adds the routes. Only code in `src/server`, `src/plugins` and `src/test` may import it.
- **`test-support.js`** holds the in-memory repository plugin, which the test server registers. Only a test may import it.

[`src/modules.md`](../modules.md) describes the shape every module takes.

## A correction's status

Every correction records its changes, the request they were sent in, and who sent them and when. Its `status` says what else it holds:

| Status      | Means                                                                                  | Also holds                                                                                                                                   |
| ----------- | -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `pending`   | The request was sent, and whether the registration service applied it is not known     | Nothing                                                                                                                                      |
| `corrected` | The registration service answered that it applied the request, the first time or since | `result`: the pairs with what became of each and the years it changed, the ORS IDs it released, its warnings and the applications it changed |

The request is the registration service's business, so the routes do not serve it.

## Routes

Every route answers in [JSON:API 1.1](https://jsonapi.org/format/1.1/), as [the HTTP API design guide](../../.claude/skills/designing-http-apis/SKILL.md) says every new API does, and needs the `admin.overseas-site-match-decisions` scope, which only the two service maintainer tiers hold.

| Route                                                                                          | Does                                                                            |
| ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `GET /ors-id-corrections`                                                                      | Lists every correction, by registration number                                  |
| `POST /ors-id-corrections`                                                                     | Has the registration service correct a registration, and records it             |
| `GET /organisations/{organisationNumber}/registrations/{registrationNumber}/ors-id-correction` | Reads a registration's correction                                               |
| `POST /ors-id-correction-previews`                                                             | Asks the registration service what a correction would change, and keeps nothing |

A client sends a correction or a preview as the same attributes, under the type `orsIdCorrections` or `orsIdCorrectionPreviews`. The server records who made a correction and when, so neither is a client's to send, and it gives the correction its id. Only a person can correct, because the registration service records who corrected. A preview is not kept, so it answers 200 and has no address.

The route turns the changes into pairs, each from an ORS ID a copy has to the ORS ID it is to have. It sends each pair once, and leaves out a change to the ORS ID a copy already has. A change to a copy with no ORS ID gets a 422 with code `copy-has-no-ors-id`, because no pair can name the copy, and changes that leave nothing to change get a 422 with code `nothing-to-change`. Clashes between the changes are the match decisions' business, and the registration service refuses any that reach it.

The route gives each new request a request ID, and records the correction as pending before it sends the request. A registration already corrected gets a 409 with code `correction-exists`. Where the registration service refuses a new request, the route answers 422 with code `registration-service-refused`, with an error for each problem it names whose detail gives its own code, and removes the pending correction so the changes can be sent again. Any other failure answers 502 and leaves the correction pending, because a request that fails may still have been applied. Without the registration service's credentials configured, the routes answer 503.

The same changes sent for a pending correction send its request again, request ID and all, for the person who first sent it. The registration service gives what it did with that request the first time, or applies it now, and the correction is then corrected. A refusal of a request sent again answers 422 and leaves the correction pending, in case the first sending was applied. Other changes for a pending correction get a 409 with code `correction-pending`, and nothing is sent.

## The registration service's endpoint

`registration-service-ors-ids.js` calls the endpoint RA-867 describes. It is the one source file that changes when that endpoint changes, along with its tests and the stand-in the route tests serve. It names the person in the `x-cdp-user-id` and `x-cdp-user-name` headers. A problem of `concurrent_change` is not a refusal, because the registration service asks for the request to be sent again.

## Shape

- **`repository/`** holds the port, its MongoDB and in-memory adapters, and the contract tests both adapters pass.
- **`routes/`** holds the routes, the resources they serve and the documents they declare.
- **`registration-service-ors-ids.js`** is the client for the registration service's endpoint.
