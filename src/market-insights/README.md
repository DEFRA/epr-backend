# Market insights

This module produces the market insights publication, which the four regulators are under a statutory duty to produce: the aggregated, anonymised UK view of accredited reprocessor and exporter activity that GOV.UK carries. It renders figures the rest of the service already computes, and serves them as JSON, a workbook and a zip of CSV files.

Code outside the module imports from two entry points, and each lists its exports by name:

- **`index.js`** is the public interface: the waste balance aggregation that summary logs tests check their figures against.
- **`plugin.js`** holds the plugin that adds the routes. Only code in `src/server`, `src/plugins` and `src/test` may import it.

[`src/modules.md`](../modules.md) describes the shape every module takes.

Lint refuses any other import into the module, but it cannot see a `vi.mock` path or a JSDoc type import.

## Shape

- **`domain/`** holds the publication's rules: the figures of each page, the nation segments, the confidentiality rule for figures drawn from few operators, and the workbook's text and style.
- **`application/`** reads the ledger, the row states, the organisations and the reports, builds each page's table, and builds the workbook and the zip.
- **`routes/`** holds the HTTP endpoints, which need the `marketDataRead` scope.
- **`accredited-operator-test-helpers.js`** inserts accredited operators for the module's own tests.

## Gaps from the guide

Each gap quotes the rule in [`src/modules.md`](../modules.md) that it departs from.

- **`index.js` loads config, the logger and Boom.** The aggregation imports the reports, organisation read model and waste balances code, and that code reaches the config module, the logger and the auditing client. So importing `index.js` validates config. The rule: `index.js` "loads no route, adapter or Hapi code."
- **The aggregation imports other modules' internals.** It imports the waste balances module's ledger schema, read model accreditations and classification, and the summary logs module's table schemas, by path. The rule: "Code outside a module reaches it through these three files only." Lint does not enforce this until those modules are fenced.
