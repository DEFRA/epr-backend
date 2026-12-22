# Modules

A module is a directory directly under `src/`, such as `src/organisation-read-model/`, that owns one responsibility. Its README names its entry points, which is how to tell a module from any other directory. [ADR 0061](https://github.com/DEFRA/epr-re-ex-service/blob/main/docs/architecture/decisions/0061-structure-of-epr-backend-modules.md) records the decision behind this guide, and each module's README says what the module serves and how it is laid out inside.

## What a module owns

A module owns everything that serves its responsibility:

- **its domain types** and the pure rules over them,
- **the ports for its data** and every adapter of each, such as MongoDB and in-memory,
- **its routes,**
- **the application services and queue command handlers that serve its responsibility.**

An application service or command handler that needs another module's data reads it through that module's port, and declares the port as a dependency. One that draws on several modules equally, and serves no single module's responsibility, is a module of its own.

Domain vocabulary, such as a model's types or the format of a registration number, goes out through the owning module's `index.js`. Technical code with no domain owner, such as authentication, logging and the server setup, stays outside the modules. So `src/common/`, `src/plugins/`, `src/server/` and `src/test/` are not modules.

## Where a module's boundary goes

A module's boundary follows which service owns its data in the end, so the code that serves a kind of data sits behind one boundary. Re-ex is handing some of its data to other services:

| Data                 | Owning service in the end                        |
| -------------------- | ------------------------------------------------ |
| Organisations        | Manage Account, or another service outside re-ex |
| Registrations        | Reg Accred                                       |
| 2026 accreditations  | Reg Accred                                       |
| 2027+ accreditations | Reg Accred                                       |

Overseas sites go to Reg Accred too. Everything else, such as waste records, waste balances, PRNs and operator reports, stays with re-ex.

These rules are the default, and code departs from them where there is a reason to:

- **Code that serves or changes only registrations and accreditations sits in a module of its own.**
- **Code that edits an organisation as a whole,** such as a trading name change, sits with organisations.
- **A port doesn't mix registrations or accreditations with other data.** A port of the organisations module reads and writes organisations.

Two exceptions are known, and others may turn up:

- **The organisation read model's port may mix them, for reads only.** It also serves the 2027+ accreditations that re-ex reads from Reg Accred.
- **The `PUT` of `/v1/organisations/{id}` and its dev endpoint replace a whole organisation document,** nested registrations and accreditations included. They sit with organisations.

## Entry points

A module has up to three entry points, and each lists its exports by name.

- **`index.js`** is the public interface. It holds the module's types, including the type of each port it provides, its constants and its pure rules. It loads no route, adapter or Hapi code, as [below](#what-an-index-may-load). Any code may import it.
- **`plugin.js`** holds the module's production plugins and the rest of its server-side wiring: its route plugin, the production adapter plugin for each port it provides, and any command handlers the queue consumer runs for it. Only code in `src/server/`, `src/plugins/` and `src/test/` imports it.
- **`test-support.js`** holds the module's in-memory adapters, their plugins and its test builders, for other code's tests. Only tests import it.

Code outside a module reaches it through these three files only. That covers every import, including a JSDoc type import, such as `@import` or `import()` in a type annotation, and the path given to `vi.mock`.

Lint enforces this only for a module that `eslint.config.js` fences, and only for an import in code, such as an `import` statement, a re-export or an `import()` call. Each fenced module has a `moduleFence` there, which names its entry points. It treats a file as a test when it sits under `src/test/`, or is named `*.test.js`, `*.contract.js`, `*-test-helpers.js`, `test-fixtures.js` or `test-support.js`. Lint does not see a JSDoc type import or a `vi.mock` path, so review catches those.

## What an index may load

An `index.js` loads no route, adapter or Hapi code, of its own module or any other, however many files down its imports lead. Any code may import an `index.js`, and whatever the index loads, that code loads too, even a domain rule that wants one constant. An index that reached an in-memory adapter would stop the production image starting while the tests still passed, because `.dockerignore` leaves `inmemory.js` files out of the image.

Hapi code is the server, plugins, routes and any function that takes Hapi's request toolkit, `h`. These are not Hapi code, so an `index.js` may load them:

- **`@hapi/boom`,**
- **the shared logger,** and the `@defra/hapi-tracing` it brings with it.

An `index.js` may also load the schemas, port types and stored-record types that sit beside an adapter in a `repository/` directory. A JSDoc type import loads no code, so it does not count.

CI enforces this. `src/test/hapi-code-reached.test.js` follows the imports of every module's `index.js` and names the chain of files that leads to each breach. It goes by names and shapes, so review catches what these miss:

- **A route or a plugin** is known by its file's name and directory, or by the shape of its object.
- **An adapter** is known by its file's name, by a client package it loads, such as `mongodb`, by a call to `fetch`, or by a parameter named `db`, `database`, `mongoDb`, `mongoClient` or `collection`.
- **A function that takes the request toolkit** is known by a parameter named `h` or `_h`, and one that takes the server by a parameter named `server`. Give those parameters no other name.

## The index and the port

- **The port is how a caller asks the module to do something.** Callers use it from the request or from `server.app`, typed by the port's type from `index.js`.
- **`index.js` describes what those requests take and return.**

A module uses another module's capability only through its port, never through its adapter or its store. A capability that several modules need is a port of its owning module, with an application service in front where callers need more than storage. A service that combines several modules' ports for one caller is built in the caller's module and is not a port of its own.

## Plugins

Whether a module exposes a single plugin, rather than a route plugin and one plugin for each adapter, is left open, and one module trials a single plugin.

- **A route plugin takes its config as options.** The server setup reads the config and passes the plugin plain values, and `register` uses them to build or choose its routes, so no route reads config itself. A route plugin behind a feature flag is always registered, and takes the flag's value as an option.
- **Each adapter of a port is its own plugin, made with `portAdapter`** from `src/plugins/port-adapter.js`. It is named after the port, which is the port's key in `ServerApp` in `src/common/hapi-types.js`, and it provides that key and nothing else. A port's adapters share the name, so Hapi refuses a server that registers two of them.
- **The server setup makes the decisions.** It picks the adapter, reads the config and feature flags, and passes the adapter plain values as its options. An adapter never sees config or a feature flag.
- **An adapter declares the ports it needs,** and `mongodb` when it needs the database. When the server starts, the adapter is built from its options and those dependencies alone. It provides its port on `server.app` and on each request, so an adapter built per request logs with that request's logger.

## Dependencies between plugins

A plugin names the ports it needs. Hapi checks them when the server initialises and refuses to start while a provider is missing, so every server, test servers included, is initialised before use.

- **An adapter reads its dependencies only when the server starts,** so the order of the server's plugin list does not matter.
- **A plugin that reads a port only at runtime lists it in Hapi's `dependencies` field,** and reads it in its handlers or its `start` listener. That includes a route plugin and the queue consumer.

## Registering plugins

Both the production server in `src/server/server.js` and the test server in `src/test/create-test-server.js` register their plugins through `serverPlugins` in `src/plugins/server-plugins.js`. Each server passes it the infrastructure it chose, and `serverPlugins` adds the shared plugins around them.

- **Every module's route plugin is registered through `moduleRoutePlugins`** in `src/plugins/server-plugins.js`, with the options the server setup reads from config.
- **Every other plugin that provides a port or needs one is infrastructure,** such as an adapter plugin or the queue consumer.
- **The production server registers each port's real adapter.** The test server registers its in-memory adapter, unless a test passes its own implementation of the port through `createTestServer`'s `repositories` option.
- **Code that runs beside the server, such as a migration runner, takes its ports from the started server's `server.app`.** It builds no adapter of its own.

## Tests

- **Tests replace a port, never anything built from it.**
- **A module's contract tests run every adapter of each port it provides, from inside the module,** and replace nothing.
