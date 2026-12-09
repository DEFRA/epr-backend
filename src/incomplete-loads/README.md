# Incomplete loads

This module tells an exporter which loads of a year's latest submitted summary log are still incomplete, so they can carry them into the next year's log. A load is incomplete while the next year's linking table could still link to it: it meets none of that table's complete conditions (ADR-0060). A reprocessor's tables link no years, so it never has incomplete loads.

Code outside the module imports from one entry point:

- **`plugin.js`** holds the plugin that adds the routes. Only code in `src/server`, `src/plugins` and `src/test` may import it.

[`src/modules.md`](../modules.md) describes the shape every module takes.

## Routes

Every route needs the `organisation.read` scope. The checks answer in [JSON:API 1.1](https://jsonapi.org/format/1.1/), as [the HTTP API design guide](../../.claude/skills/designing-http-apis/SKILL.md) says every new API does; the CSVs answer `text/csv`, and their errors are JSON:API too. The paths address a stream as ADR-0053 does, as the ledger's do.

| Route                                                                                                                           | Does                                                     |
| ------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `GET /organisations/{organisationNumber}/registrations/{registrationNumber}/incomplete-loads/{year}`                            | Checks the registered-only stream of the year            |
| `GET /organisations/{organisationNumber}/registrations/{registrationNumber}/accreditations/{year}/incomplete-loads`             | Checks the stream of the accreditation held in the year  |
| `GET /organisations/{organisationNumber}/registrations/{registrationNumber}/incomplete-loads/{year}/records.csv`                | Lists the registered-only stream's incomplete loads      |
| `GET /organisations/{organisationNumber}/registrations/{registrationNumber}/accreditations/{year}/incomplete-loads/records.csv` | Lists the incomplete loads of the accreditation's stream |

A check's `hasIncompleteLoads` is true when the stream's latest submitted summary log has an incomplete load, and only then does the resource carry a `records` link. Its `id` is the stream's ledger id, which names the accreditation where there is one. An accreditation slot the registration holds nothing in is a 404 with code `no-accreditation`.

A CSV lists the loads in row ID order, with the row ID of the year after's row linked to each, why it is incomplete, and its columns under the 2026 template's headings. With nothing to list it holds the header row alone. It is named for the accreditation, or the registration where there is none, and the year.

## Shape

- **`domain/`** says why a load is incomplete.
- **`application/`** reads the stream's latest submitted rows, keeps the incomplete ones and writes them as CSV.
- **`routes/`** holds the routes, the resource they serve and the document they declare.
