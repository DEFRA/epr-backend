# Incomplete loads

This module tells an exporter which loads of a year's latest submitted summary log are still incomplete, so they can carry them into the next year's log. A load is incomplete while the next year's linking table could still link to it: it meets none of that table's complete conditions (ADR-0060). A reprocessor's tables link no years, so it never has incomplete loads.

Code outside the module imports from one entry point:

- **`plugin.js`** holds the plugin that adds the routes. Only code in `src/server`, `src/plugins` and `src/test` may import it.

[`src/modules.md`](../modules.md) describes the shape every module takes.

## Routes

Every route answers in [JSON:API 1.1](https://jsonapi.org/format/1.1/), as [the HTTP API design guide](../../.claude/skills/designing-http-apis/SKILL.md) says every new API does, and needs the `organisation.read` scope. The paths address a stream as ADR-0053 does, as the ledger's do.

| Route                                                                                                               | Does                                                    |
| ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| `GET /organisations/{organisationNumber}/registrations/{registrationNumber}/incomplete-loads/{year}`                | Checks the registered-only stream of the year           |
| `GET /organisations/{organisationNumber}/registrations/{registrationNumber}/accreditations/{year}/incomplete-loads` | Checks the stream of the accreditation held in the year |

A check's `hasIncompleteLoads` is true when the stream's latest submitted summary log has an incomplete load, and only then does the resource carry a `records` link. Its `id` is the stream's ledger id, which names the accreditation where there is one. An accreditation slot the registration holds nothing in is a 404 with code `no-accreditation`.

## Shape

- **`application/`** reads the stream's latest submitted rows and keeps the incomplete ones.
- **`routes/`** holds the routes, the resource they serve and the document they declare.
