# ORS ID corrections

This module has the registration service correct the ORS IDs of one registration's overseas sites at a time, and keeps, for a time, a record of each registration whose changes it has sent. The admin UI builds each registration's changes from the overseas site match decisions, previews them, then applies them, one registration at a time. The record lets it see which registrations are done, so a run that stops part way resumes without sending any registration's changes twice.

A correction names the registration by its organisation number and registration number, and lists one change for each registration service copy of a site whose ORS ID changes. A copy is named by its application's year, the application's reference where it has one, and its site ID, because a site ID is unique only within one application. A change's new ORS ID is three digits, or `null` to have the registration service give the copy a new one.

The collection is temporary. Once the registration service has corrected its ORS IDs in production, nothing needs it, and the whole module goes, with its wiring.

Code outside the module imports from three entry points:

- **`index.js`** is the public interface: the type of the repository port. It loads no route, adapter or Hapi code.
- **`plugin.js`** holds the MongoDB adapter's plugin, which provides the repository, and the plugin that adds the routes. Only code in `src/server`, `src/plugins` and `src/test` may import it.
- **`test-support.js`** holds the in-memory repository plugin, which the test server registers. Only a test may import it.

[`src/modules.md`](../modules.md) describes the shape every module takes.

## A correction's status

Every correction records its changes, each with the ORS ID its copy had in the registration service just before they were sent, and who sent them and when. Its `status` says what else it holds:

| Status      | Means                                                                                                       | Also holds                                                                                     |
| ----------- | ----------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `pending`   | The changes were sent, and whether the registration service applied them is not known                       | Nothing                                                                                        |
| `corrected` | The registration service answered that it applied them                                                      | `sites`: what it says became of each site, which gives the ORS ID it chose for a `null` change |
| `confirmed` | A person completed a pending correction, and a read of the registration service found every change in place | `orsIdsFound`: the ORS ID each copy had, and who completed it and when                         |

## Routes

Every route answers in [JSON:API 1.1](https://jsonapi.org/format/1.1/), as [the HTTP API design guide](../../.claude/skills/designing-http-apis/SKILL.md) says every new API does, and needs the `admin.overseas-site-match-decisions` scope, which only the two service maintainer tiers hold.

| Route                                                                                                       | Does                                                                            |
| ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `GET /ors-id-corrections`                                                                                   | Lists every correction, by registration number                                  |
| `POST /ors-id-corrections`                                                                                  | Has the registration service correct a registration, and records it             |
| `GET /organisations/{organisationNumber}/registrations/{registrationNumber}/ors-id-correction`              | Reads a registration's correction                                               |
| `POST /organisations/{organisationNumber}/registrations/{registrationNumber}/ors-id-correction/completions` | Completes a pending correction from a read of the registration service          |
| `POST /ors-id-correction-previews`                                                                          | Asks the registration service what a correction would change, and keeps nothing |

A client sends a correction or a preview as the same attributes, under the type `orsIdCorrections` or `orsIdCorrectionPreviews`. The server records who made a correction and when, so neither is a client's to send, and it gives the correction its id. Only a person can correct or complete, because the registration service records who corrected.

A registration's changes are sent once. The route reads each copy's ORS ID from the registration service, then records the correction as pending before it sends the changes, so a second request for the registration gets a 409 with code `correction-exists` and nothing is sent. A change to a copy the registration service does not hold gets a 422 with code `copy-not-held`, and nothing is recorded or sent. A preview is not kept, so it answers 200 and has no address.

Where the registration service refuses a correction, the route answers 422 with code `registration-service-refused`, removes the pending correction so the changes can be sent again, and the detail gives the registration service's own code. Where the refusal names sites, each change for those sites gets an error that points at it. Any other failure of the registration service answers 502 and leaves the correction pending, because a live call that fails may still have been applied. Without the registration service's credentials configured, the routes answer 503.

A completion sends a document of type `orsIdCorrectionCompletions` with no attributes, and changes nothing in the registration service. Where every change is in place, it confirms the correction. Where none is, it removes the correction, so the changes can be sent again. Its 200 says which, as `confirmed` or `removed`. A change with a new ORS ID is in place when its copy has that ID, and a `null` change when its copy has an ORS ID other than the one it had before. Where only some changes are in place, it answers 409 with code `outcome-unclear` and leaves the correction pending for a person to look into. A correction that is not pending gets a 409 with code `correction-complete`. Until the call that sent its changes has had time to end, a pending correction gets a 409 with code `send-in-progress`, because a completion could otherwise remove a correction the call is about to answer.

## The registration service's endpoint

The registration service has yet to publish its endpoint, so `registration-service-ors-ids.js` calls the draft in RA-867. It is the one source file that changes when the endpoint is published, along with its tests and the stand-in the route tests serve. The draft names each site by its site ID alone, while the registration service decides what names a site. A site ID is unique only within one application, so a correction that changes copies on different applications with the same site ID gets a 422 with code `indistinct-sites`, and nothing is sent.

The ORS IDs a correction records before it sends its changes, and those a completion finds, come from the registration service's read of a registration, which the overseas sites module provides.

## Shape

- **`repository/`** holds the port, its MongoDB and in-memory adapters, and the contract tests both adapters pass.
- **`routes/`** holds the routes, the resources they serve and the documents they declare.
- **`registration-service-ors-ids.js`** is the client for the registration service's endpoint.
