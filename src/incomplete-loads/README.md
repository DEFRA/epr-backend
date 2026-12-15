# Incomplete loads

This module tells an exporter whether it can list the loads of a year's summary log that the next year's log can still link to (ADR-0060), so they can carry them into the next year.

Code outside the module imports from two entry points:

- **`index.js`** is the public interface: the statuses a check answers with. It loads no route or Hapi code.
- **`plugin.js`** holds the plugin that adds the routes. Only code in `src/server`, `src/plugins` and `src/test` may import it.

[`src/modules.md`](../modules.md) describes the shape every module takes.

## Routes

Both check routes answer in [JSON:API 1.1](https://jsonapi.org/format/1.1/), as [the HTTP API design guide](../../.claude/skills/designing-http-apis/SKILL.md) says every new API does, and need the `organisation.read` scope. The paths address a stream as ADR-0053 does, as the ledger's do.

| Route                                                                                                               | Checks                                           |
| ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| `GET /organisations/{organisationNumber}/registrations/{registrationNumber}/incomplete-loads/{year}`                | The registered-only stream of the year           |
| `GET /organisations/{organisationNumber}/registrations/{registrationNumber}/accreditations/{year}/incomplete-loads` | The stream of the accreditation held in the year |

A check answers 200 for any exporter or reprocessor registration, any kind and any year, so a client can call it on every upload page. Its `status` is the first of these that holds:

| Status                  | When                                                                             |
| ----------------------- | -------------------------------------------------------------------------------- |
| `notAnExporter`         | The registration is a reprocessor's                                              |
| `notLinkable`           | No later year's template links to the year's loads                               |
| `noAccreditation`       | The registration held no accreditation in the year                               |
| `noSubmittedSummaryLog` | The stream has no submitted summary log                                          |
| `noIncompleteLoads`     | No load of its latest submitted log that the next year can link to is incomplete |
| `available`             | At least one is not, and the resource carries a `records` link                   |

The list of statuses is open, so a client treats one it does not know as not available.

The 200 for an empty accreditation slot departs from ADR-0053, which answers 404 for a route under one: the check is a speculative question about existence, not a read of something the slot owns.

A resource's `id` names the accreditation slot, as `{organisationNumber}/{registrationNumber}/accreditations/{year}`, rather than the accreditation an empty slot lacks. A registered-only one is `{organisationNumber}/{registrationNumber}/{year}`.

The stream is resolved as validation resolves the previous year's stream when it links rows to it.

## Records

An `available` resource's `records` link serves the loads as CSV, at the check's path plus `/records.csv`. The routes sit outside JSON:API content negotiation, so they answer whatever `Accept` a client sends, and need the same scope.

- `200 text/csv; charset=utf-8`, as an attachment named `{accreditationNumber}-{year}-incomplete-loads.csv`, or `{registrationNumber}-{year}-incomplete-loads.csv` for a registered-only stream.
- One line per load of the stream's latest submitted log that the next year's linking table can still link to, by the rule validation refuses a link to a complete row with, in row ID order.
- Each load gives its row ID, the ID of the row in the next year's latest submitted log that links to it, if any, and the identifying columns its table schema declares, under the template's headings.
- `404` for every other status, as a JSON:API error document whose `code` is `not-an-exporter`, `not-linkable`, `no-accreditation`, `no-submitted-summary-log` or `no-incomplete-loads`.

Each download is logged.

## Shape

- **`application/`** decides a stream's status and lists its incomplete loads.
- **`routes/`** holds the routes, the resource they serve and the document they declare.
