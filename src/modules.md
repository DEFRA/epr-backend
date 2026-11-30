# Modules

A module is a directory directly under `src/`, such as `src/organisation-read-model/`, that owns one responsibility. Other code reaches it only through its entry points. This guide is the shape every module is built to. [ADR 0061](https://github.com/DEFRA/epr-re-ex-service/blob/main/docs/architecture/decisions/0061-structure-of-epr-backend-modules.md) records the decision behind it, and each module's README says what the module serves and how it is laid out inside.

## What a module owns

A module owns everything that serves its responsibility:

- **its domain types** and the pure rules over them,
- **the ports for its data** and every adapter of each, such as MongoDB and in-memory,
- **its routes,**
- **the application services and queue command handlers that serve its responsibility.**

An application service or command handler that needs another module's data reads it through that module's port, and declares the port as a dependency. One that draws on several modules equally, and serves no single module's responsibility, is a module of its own.

Domain vocabulary, such as a model's types or the format of a registration number, goes out through the owning module's `index.js`. Technical code with no domain owner, such as authentication, logging and the server setup, stays outside the modules. So `src/common/`, `src/plugins/`, `src/server/` and `src/test/` are not modules.

## Where a module's boundary goes

A module's boundary follows which service owns its data in the end, so that code leaves with the data it serves. Re-ex is handing some of its data to other services:

| Data                 | Owning service in the end                        |
| -------------------- | ------------------------------------------------ |
| Organisations        | Manage Account, or another service outside re-ex |
| Registrations        | Reg Accred                                       |
| 2026 accreditations  | Reg Accred                                       |
| 2027+ accreditations | Reg Accred                                       |
| Overseas sites       | Reg Accred                                       |

Everything else, such as waste records, waste balances, PRNs and operator reports, stays with re-ex.

- **Code that serves or changes only registrations and accreditations sits in a module of its own,** so it leaves for Reg Accred when that module is deleted.
- **Code that edits an organisation as a whole,** such as a trading name change, sits with organisations.
- **A port that writes serves data on one side of that line only.** The organisations port reads and writes organisations. Writes to registrations and 2026 accreditations go through a port in a module of their own.
- **Reads that need sight of accreditations go through the organisation read model's port,** which also serves the 2027+ accreditations re-ex reads from Reg Accred.
- **Code that edits an overseas site leaves with the sites,** and re-ex reads the sites from Reg Accred.

Replacing a whole organisation document, nested registrations and accreditations included, is the one write that crosses these lines. The `PUT` of `/v1/organisations/{id}` and its dev endpoint do that, and they sit with organisations. New code does not use them.

## Entry points

A module has up to three entry points, and each lists its exports by name.

- **`index.js`** is the public interface. It holds the module's types, including the type of each port it provides, its constants and its pure rules. It loads no route, adapter or Hapi code. Any code may import it.
- **`plugin.js`** holds the module's production plugins: its route plugin, one adapter plugin for each port it provides, and any command handlers the queue consumer runs for it. Only code in `src/server/`, `src/plugins/` and `src/test/` imports it.
- **`test-support.js`** holds the module's in-memory adapters, their plugins and its test builders, for other code's tests. It exports no real adapter. Only tests import it.

Code outside a module reaches it through these three files only. That covers every import, including a JSDoc type import, such as `@import` or `import()` in a type annotation, and the path given to `vi.mock`.

Lint enforces this only for a module that `eslint.config.js` fences, and only for an import in code, such as an `import` statement, a re-export or an `import()` call. Each fenced module has a `moduleFence` there, which names its entry points and tells a test by its path and file name. Lint does not see a JSDoc type import or a `vi.mock` path, so review catches those.

## The index and the port

A module's index and its port are one interface, split by role.

- **The port is how a caller asks the module to do something,** whether that is fetching, saving, sending or any other application service. Callers use it from the request or from `server.app`, typed by the port's type from `index.js`.
- **`index.js` describes what those requests take and return.** It holds the module's types, its constants, and the rules that answer questions about a value of those types. Callers import it.

A module uses another module's capability only through its port, never through its adapter or its store. A capability that several modules need is a port of its owning module, with an application service in front where callers need more than storage. A service that combines several modules' ports for one caller serves that caller's responsibility, so it is built in the caller's module and is not a port of its own.

## Plugins

A module offers routes, ports, or both.

- **Routes go in a route plugin.**
- **A route plugin takes its config as options.** The server setup reads the config and passes the plugin plain values, and `register` uses them to build or choose its routes, so no route reads config itself. A route plugin behind a feature flag is always registered, and takes the flag's value as an option.
- **Each adapter of a port is its own plugin, made with `portAdapter`** from `src/plugins/port-adapter.js`. It is named after the port, which is the port's key in `ServerApp` in `src/common/hapi-types.js`, and it provides that key and nothing else. A port's adapters share the name, so Hapi refuses a server that registers two of them.
- **The server setup makes the decisions.** It picks the adapter, reads the config and feature flags, and passes the adapter plain values as its options. An adapter never sees config or a feature flag.
- **An adapter declares the ports it needs,** and `mongodb` when it needs the database. When the server starts, the adapter is built from its options and those dependencies alone. It provides its port on `server.app` and on each request, so an adapter built per request logs with that request's logger.

## Dependencies between plugins

A plugin names the ports it needs. Hapi checks them when the server initialises and refuses to start while a provider is missing, so every server, test servers included, is initialised before use.

- **An adapter reads its dependencies only when the server starts,** so the order of the server's plugin list does not matter.
- **A plugin that reads a port only at runtime lists it in Hapi's `dependencies` field,** and reads it in its handlers or its `start` listener. A route plugin and the queue consumer both work this way.

## Registering plugins

Both the production server in `src/server/server.js` and the test server in `src/test/create-test-server.js` register their plugins through `serverPlugins` in `src/plugins/server-plugins.js`. Each server passes it the infrastructure it chose, and `serverPlugins` adds the shared plugins around them.

- **Every module's route plugin is registered through `moduleRoutePlugins`** in `src/plugins/server-plugins.js`, with the options the server setup reads from config. `serverPlugins` adds or leaves out the module routes as that one list, so a route plugin registered anywhere else escapes that choice and the test of it.
- **Every other plugin that differs between production and tests is infrastructure,** such as an adapter plugin or a plugin that runs a module's queue command handlers.
- **The production server registers each port's real adapter.** The test server registers its in-memory adapter, unless a test passes its own implementation of the port through `createTestServer`'s `repositories` option.
- **Code that runs beside the server, such as a migration runner, takes its ports from the started server's `server.app`.** It builds no adapter of its own.

## Tests

- **Tests replace a port, never anything built from it.**
- **A module's contract tests run its real adapter from inside the module,** and replace nothing.
- **A test outside the module that needs the real adapter registers the module's plugins on a test server** in `src/test/`.
