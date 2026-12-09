# Contributing

<!-- prettier-ignore-start -->
<!-- TOC -->

- [Contributing](#contributing)
  - [Requirements](#requirements)
    - [Node.js](#nodejs)
    - [Gitleaks](#gitleaks)
    - [Mise](#mise)
    - [Secrets](#secrets)
    - [ADR tools](#adr-tools)
  - [Documentation](#documentation)
    - [Architecture Decision Records (ADRs)](#architecture-decision-records-adrs)
  - [Local development](#local-development)
    - [Setup](#setup)
    - [Testing endpoints](#testing-endpoints)
    - [Development](#development)
    - [Testing](#testing)
      - [Journey tests](#journey-tests)
    - [Production](#production)
    - [Npm scripts](#npm-scripts)
    - [Update dependencies](#update-dependencies)
    - [Formatting](#formatting)
      - [Windows prettier issue](#windows-prettier-issue)
    - [Database GUI](#database-gui)
    - [Database export/restore](#database-exportrestore)
      - [Exporting from a non-prod CDP environment](#exporting-from-a-non-prod-cdp-environment)
      - [Exporting a database from a local environment](#exporting-a-database-from-a-local-environment)
      - [Restoring a database to a local environment](#restoring-a-database-to-a-local-environment)
  - [Development helpers](#development-helpers)
    - [MongoDB Locks](#mongodb-locks)
    - [Proxy](#proxy)
  - [Docker](#docker)
    - [Development image](#development-image)
    - [Production image](#production-image)
    - [Docker Compose](#docker-compose)
  - [Cognito](#cognito)
    - [Prerequisites](#prerequisites)
    - [Visual Studio Code](#visual-studio-code)
    - [Curl / other access](#curl--other-access)
      - [AWS Cognito](#aws-cognito)
      - [Cognito stub](#cognito-stub)
  - [Logging](#logging)
    - [Request-scoped vs Global Logger](#request-scoped-vs-global-logger)
      - [Handling errors](#handling-errors)
      - [Logging Events](#logging-events)
  - [Auditing](#auditing)
  - [Repository](#repository)
    - [Pull Requests](#pull-requests)
    - [Dependabot](#dependabot)
    - [SonarCloud](#sonarcloud)
  - [Deployments](#deployments)
    - [Secrets and Environment Variables](#secrets-and-environment-variables)
  - [Demo applications](#demo-applications)
    - [DEFRA form test](#defra-form-test)
  - [GOV.UK Notify Setup](#govuk-notify-setup)
    - [Access](#access)
    - [Using Templates](#using-templates)
    - [Development Notes](#development-notes)
  - [Scripts](#scripts)
      - [Mongo performance tests](#mongo-performance-tests)

<!-- TOC -->
<!-- prettier-ignore-end -->

## Requirements

### Node.js

Please install [Node.js](http://nodejs.org/) `>= v22` and [npm](https://nodejs.org/) `>= v11`. You will find it
easier to use the Node Version Manager [nvm](https://github.com/creationix/nvm)

To use the correct version of Node.js for this application, via nvm:

```bash
cd epr-backend
nvm use
```

### Gitleaks

[Gitleaks](https://github.com/gitleaks/gitleaks) is required for pre-commit secret scanning and must be available on your PATH.

The simplest install on macOS/Linux is via [mise](#mise)

```bash
mise trust && mise install
```

Alternatively, install directly:

- macOS: `brew install gitleaks`
- Linux/Windows: see the [gitleaks releases page](https://github.com/gitleaks/gitleaks/releases)

### Mise

[mise](https://mise.jdx.dev/) - a polyglot version manager that reads `mise.toml` in this repo to install the correct pinned versions

1. [Install](https://mise.jdx.dev/getting-started.html#installing-mise-cli)
2. [Activate](https://mise.jdx.dev/getting-started.html#activate-mise) in your shell

### Secrets

Certain secrets are required to run this repository, to ensure these are safeguarded we use [Docker Compose Secrets](https://docs.docker.com/compose/how-tos/use-secrets/) during local development.

To configure these, please complete the following actions:

1. Obtain the necessary secret values from a team member
2. Create the following Env Var(s):
   - `export GOVUK_NOTIFY_API_KEY=AskTeamMemberForSecretValue`
3. Optionally [persist these Env Vars in your CLI environment](https://unix.stackexchange.com/questions/117467/how-to-permanently-set-environmental-variables)

> [!NOTE]
> Docker Compose secrets cannot be accidentally exposed via `process.env`

> [!IMPORTANT]
> Secrets also need to be managed on CDP, [see here for next steps](#secrets-and-environment-variables)

### ADR tools

To simplify the creation and management of ADRs, please [install ADR tools](https://github.com/npryce/adr-tools/blob/master/INSTALL.md)

## Documentation

Please see the [root `README.md`](./README.md).

### Architecture Decision Records (ADRs)

This project uses ADRs and `adr-tools`, to create new ADRs:

1. Ensure you have [installed adr-tools](#adr-tools)
2. From any directory in the repository: `adr new {name of ADR}`
3. Complete the Context, Decision & Consequence sections
4. Commit and push the code, the TOC file should be updated automatically

## Local development

### Setup

After cloning, install dependencies and configure git hooks:

```bash
npm ci
npm run setup:husky
```

`.npmrc` sets `ignore-scripts=true` (per the [Defra Node.js standard](https://defra.github.io/software-development-standards/standards/node_standards/)) to defend against compromised-package supply-chain attacks. That blocks the project's own `postinstall` step (which would otherwise wire husky's `core.hooksPath` into `.git/config`), so it's run explicitly as a second step. Running scripts via `npm run` directly is not affected by `ignore-scripts`.

### Testing endpoints

For basic development and manual testing purposes:

1. Install Postman (or similar)
1. Import the [Postman environments and collections](./postman) for this project
1. Manually update the request payloads in the collection using [the test fixtures](./src/data/fixtures/)
   - by default the request payloads in the collection are empty (to avoid duplication of the payloads)
1. Start the service and its dependencies with `docker compose up`
   - [optional] Obtain the (`epr-backend`) API service address (including port) with `docker compose ps` and update the [Local](./postman/local.postman_environment.json) Postman environment (if necessary)
1. Call the endpoints you want to test via Postman

> [!NOTE]
> Restrictions apply when calling the API on a lower environment via your local machine. You will need to generate a `x-api-key` and set the value in the environment variables in Postman. Documentation on how to do so can be found [here](https://portal.cdp-int.defra.cloud/documentation/how-to/developer-api-key.md)

### Development

> [!TIP]
> You probably won't need this command as you're more likely to need a stack of docker containers running via compose,
> [see below on how to run and access them](#docker-compose).

To run the application in `development` mode run:

```bash
npm run dev
```

Outside compose, the app will not start without `CDP_UPLOADER_CALLBACK_HMAC_KEY`. Locally any 64 lowercase hex characters will do.

It also loads external (2027 onwards) accreditations from Reg Accred by default, and will not start without `REG_ACCRED_API_SHARED_SECRET`. Locally, read them from the `external-accreditations` stub collection instead:

```bash
export CDP_UPLOADER_CALLBACK_HMAC_KEY=$(openssl rand -hex 32)
export EXTERNAL_ACCREDITATION_SOURCE=MONGO_STUB_COLLECTION
```

### Testing

To test the application run:

```bash
npm run test
```

#### Journey tests

Journey tests live in [DEFRA/epr-backend-journey-tests](https://github.com/DEFRA/epr-backend-journey-tests).

To develop journey tests alongside your work, create a branch in that repo matching your backend branch name.
The CI picks up the matching branch automatically, and uses `main` where no match is found.

Merging journey test branches back to main is a separate manual step.

To generate data locally for testing (This assumes your service and relevant Docker services are running), please refer to the [Test Data Generation documentation](https://github.com/DEFRA/epr-backend-journey-tests?tab=readme-ov-file#running-the-data-generator-for-epr-backend)

### Production

To mimic the application running in `production` mode locally run:

```bash
npm start
```

### Npm scripts

All available Npm scripts can be seen in [package.json](./package.json).
To view them in your command line run:

```bash
npm run
```

### Update dependencies

> [!TIP]
> You probably won't need this command as you're more likely to rely on Dependabot,
> [see below for more info](#dependabot).

To update dependencies use [npm-check-updates](https://github.com/raineorshine/npm-check-updates):

> The following script is a good start. Check out all the options on
> the [npm-check-updates](https://github.com/raineorshine/npm-check-updates)

```bash
ncu --interactive --format group
```

### Formatting

#### Windows prettier issue

If you are having issues with formatting of line breaks on Windows update your global git config by running:

```bash
git config --global core.autocrlf false
```

### Database GUI

To access the MongoDB via GUI, you can use whichever database GUI client works best for you.

MongoDB produce their own tools called [Compass (free download)](https://www.mongodb.com/products/tools/compass).

Setup should be zero config, please add steps here if you discover otherwise.

### Database export/restore

#### Exporting from a non-prod CDP environment

See the [CDP process for exporting a non-prod database](https://github.com/DEFRA/cdp-documentation/blob/080aee7c5736af4c91d982aba8fc4a689ef896bd/how-to/developer-toolbox.md#export-mongo-database)

> [!TIP]
> Use timestamps in the export archive file name, e.g.
> `mongodump --uri=${MONGO_URI} --gzip --archive=$(date +"%Y-%m-%dT%H:%M:%S").archive`

#### Exporting a database from a local environment

You'll need to command line access on the local environment running mongo,
most likely that will be the mongodb docker container.

1. Create a mount directory for database backups: `mkdir -p mongodb-backups`
2. Rebuild the docker containers: `docker compose down && docker compose up --build -d`
3. Find the name of the mongodb container with `docker compose ps`
4. ssh into the container: `docker exec -it <NAME-OF-CONTAINER> /bin/bash`
5. Export the database: `mongodump --gzip --archive=/backups/$(date +"%Y-%m-%dT%H:%M:%S").archive`
6. See the archive is created in the `mongodb-backups` directory of your local copy of this repository

#### Restoring a database to a local environment

> [!WARNING]
> Depending on your circumstances, restoring a database may be a destructive action

You'll need to command line access on the local environment running mongo,
most likely that will be the mongodb docker container.

1. Create a mount directory for database backups: `mkdir -p mongodb-backups`
2. Place the database archive from the steps above in the `mongodb-backups` directory of your local copy of this repository
3. Rebuild the docker containers: `docker compose down && docker compose up --build -d`
4. Find the name of the mongodb container with `docker compose ps`
5. ssh into the container: `docker exec -it <NAME-OF-CONTAINER> /bin/bash`
6. Restore the database: `mongorestore --gzip --archive=/backups/<NAME-OF-ARCHIVE>`

> [!TIP]
> Consider using `--dryRun` the first time you run `mongorestore`
>
> Consider using `--nsInclude=<namespace pattern>` to restore specific databases and/or collections
>
> [See the mongorestore docs](https://www.mongodb.com/docs/database-tools/mongorestore)

## Development helpers

### MongoDB Locks

If you require a write lock for Mongo you can acquire it via `server.locker` or `request.locker`:

```javascript
async function doStuff(server) {
  const lock = await server.locker.lock('unique-resource-name')

  if (!lock) {
    // Lock unavailable
    return
  }

  try {
    // do stuff
  } finally {
    await lock.free()
  }
}
```

Keep it small and atomic.

You may use **using** for the lock resource management.
Note test coverage reports do not like that syntax.

```javascript
async function doStuff(server) {
  await using lock = await server.locker.lock('unique-resource-name')

  if (!lock) {
    // Lock unavailable
    return
  }

  // do stuff

  // lock automatically released
}
```

Helper methods are also available in `/src/helpers/mongo-lock.js`.

### Proxy

We are using forward-proxy which is set up by default.

Node's built-in `fetch` uses it through Node's own proxy support, which reads `NODE_USE_ENV_PROXY`, `HTTPS_PROXY` and
`NO_PROXY` from the environment. Call `fetch` as normal, with no dispatcher.

Wreck, Axios, the AWS SDK and other clients built on Node's `http` and `https` modules use it through `global-agent`,
which `setupProxy` starts when a proxy URL is configured. It reads `HTTP_PROXY` and overrides any agent a caller passes
in. It ignores `NO_PROXY`, so these clients always go through the proxy.

CDP's app config supplies the proxy variables. Local runs set none, so nothing is proxied.

## Docker

### Development image

Build:

```bash
docker build --target development --no-cache --tag epr-backend:development .
```

Run:

```bash
docker run -e PORT=3001 -e CDP_UPLOADER_CALLBACK_HMAC_KEY -e EXTERNAL_ACCREDITATION_SOURCE -p 3001:3001 epr-backend:development
```

### Production image

Build:

```bash
docker build --no-cache --tag epr-backend .
```

Run:

```bash
docker run -e PORT=3001 -e CDP_UPLOADER_CALLBACK_HMAC_KEY -e EXTERNAL_ACCREDITATION_SOURCE -p 3001:3001 epr-backend
```

### Docker Compose

Use the compose setup in our [service repo](https://github.com/DEFRA/epr-re-ex-service/blob/main/CONTRIBUTING.md#docker-compose)

## Cognito

We have some [external endpoints](src/packaging-recycling-notes) that require Cognito auth

### Prerequisites

If you intend to use AWS Cognito you need to source the following from the environment you'll be targetting

- Cognito client secret
- [Developer API key](https://portal.cdp-int.defra.cloud/documentation/how-to/developer-api-key.md)

### Visual Studio Code

If you use VS Code you use [REST Client](https://marketplace.visualstudio.com/items?itemName=humao.rest-client) to make [requests](requests.http).

Add the following to [.vscode/settings.json](.vscode/settings.json) to enable
[environment switching](https://github.com/Huachao/vscode-restclient/blob/master/README.md#environments):

```json
{
  "rest-client.environmentVariables": {
    "local": {
      "baseUrl": "http://localhost:3001",
      "clientId": "5357lgchj0h0fuomqyas5r87u",
      "tokenUrl": "http://localhost:9229"
    },
    "dev": {
      "baseUrl": "https://ephemeral-protected.api.dev.cdp-int.defra.cloud/epr-backend",
      "clientId": "7qgg5p2i3c2qchb2eruplk4lnm",
      "tokenUrl": "https://epr-backend-c63f2.auth.eu-west-2.amazoncognito.com"
    }
  }
}
```

### Curl / other access

You can also get tokens via curl, there's also a [Python example in the CDP docs](https://portal.cdp-int.defra.cloud/documentation/how-to/apis.md#get-a-cognito-token)

#### AWS Cognito

Get Cognito Token

```sh
CLIENT_SECRET=<client-secret-value>

curl --request POST \
  --url https://epr-backend-c63f2.auth.eu-west-2.amazoncognito.com/oauth2/token \
  --data grant_type=client_credentials \
  --data client_id=7qgg5p2i3c2qchb2eruplk4lnm \
  --data client_secret=${CLIENT_SECRET}
```

List Packaging Recycling Notes

```sh
TOKEN=<access_token value>
DEVELOPER_API_KEY=<developer-api-key-value>

curl --request GET \
  --url 'https://ephemeral-protected.api.dev.cdp-int.defra.cloud/epr-backend/v1/packaging-recycling-notes?statuses=awaiting_acceptance' \
  --header "authorization: Bearer ${TOKEN}" \
  --header "x-api-key: ${DEVELOPER_API_KEY}"
```

#### Cognito stub

Get Cognito Token

```sh
curl --request POST \
  --url http://localhost:9229/ \
  --header 'content-type: application/x-amz-json-1.1' \
  --header 'x-amz-target: AWSCognitoIdentityProviderService.InitiateAuth' \
  --data '{"AuthFlow": "USER_PASSWORD_AUTH","ClientId": "5357lgchj0h0fuomqyas5r87u","AuthParameters": {"USERNAME": "hello@example.com","PASSWORD": "testPassword"}}'
```

List Packaging Recycling Notes

```sh
TOKEN=<AuthenticationResult.AccessToken value>

curl --request GET \
  --url 'http://localhost:3001/v1/packaging-recycling-notes?statuses=awaiting_acceptance' \
  --header "authorization: Bearer ${TOKEN}" \
  --header 'user-agent: vscode-restclient'
```

## Logging

We use [structured logging in ECS format](https://github.com/DEFRA/cdp-documentation/blob/main/how-to/logging.md).

[See the logging standards](https://defra.github.io/software-development-standards/standards/logging_standards/) for more details.

CDP implements most of the fields suggested by the Defra standards but omits the `event.category` & `event.action` fields,
to ensure these are provided in logging calls you write, please follow the examples below.

### Request-scoped vs Global Logger

**When to use which logger:**

- **In route handlers** (request-scoped contexts): Use `request.logger` from the request object. This automatically includes request correlation IDs for distributed tracing.
- **In startup, helpers, and non-request contexts**: Use the global `logger` import.

**Example: Route handler (use `request.logger`)**

```javascript
import {
  LOGGING_EVENT_ACTIONS,
  LOGGING_EVENT_CATEGORIES
} from './common/enums/event.js'

export const myRoute = {
  method: 'POST',
  path: '/my-endpoint',
  handler: async ({ payload, logger }, h) => {
    logger.info({
      message: 'Processing request',
      event: {
        category: LOGGING_EVENT_CATEGORIES.SERVER,
        action: LOGGING_EVENT_ACTIONS.REQUEST_SUCCESS
      }
    })

    return h.response().code(200)
  }
}
```

**Example: Non-request context (use global `logger`)**

```javascript
import { logger } from '#common/helpers/logging/logger.js'
import {
  LOGGING_EVENT_ACTIONS,
  LOGGING_EVENT_CATEGORIES
} from '#common/enums/event.js'

logger.info({
  message: 'Setting up database',
  event: {
    category: LOGGING_EVENT_CATEGORIES.DB,
    action: LOGGING_EVENT_ACTIONS.CONNECTION_INITIALISING
  }
})
```

#### Handling errors

Error objects are automatically formatted to ECS-compatible structured logs via Pino serializers. Simply pass the error as the `error` property:

```javascript
try {
  // ...
} catch (error) {
  logger.error({
    error,
    message: 'Could not send email',
    event: {
      category: LOGGING_EVENT_CATEGORIES.HTTP,
      action: LOGGING_EVENT_ACTIONS.SEND_EMAIL_FAILURE
    }
  })
  throw error
}
```

The error serializer automatically extracts `message`, `stack_trace`, and `type` fields in the correct format.

#### Logging Events

These are for us to define in this codebase, but as a default starting point try to use existing event values and only create
new values if genuinely necessary. By doing this, you will be making it easier to search the logs by category and
therefore helping yourself and other engineers.

You can find the [enums of event values here](./src/common/enums/event.js)

## Auditing

For those operations requiring an audit trial, we use the [CDP Auditing library](https://github.com/DEFRA/cdp-libraries/tree/main/packages/cdp-auditing#readme).

The library provides a simple `audit` function accepts either a string or a serialisable object.

```javascript
import { audit } from '@defra/cdp-auditing'

audit({
  event: { category: 'email', action: 'email_sent' },
  context: {
    template_id: 'some_template_id',
    email_address: 'example@example.com'
  }
})

// {
//   "log.level": "audit",
//   "time": "2025-08-15T16:44:49.028Z",
//   "event": {
//     "category": "email",
//     "action": "email_sent"
//   },
//   "context": {
//     "template_id": "registration",
//     "email_address": "your@email.com"
//   }
// }
```

Behind the scenes, audits are just logs with a "log.level" field set to "audit", which will be used to send them to an audit stream instead of the same OpenSearch pipeline with the other logs.

The library also provides an `enableAuditing` function that accepts a boolean to easily switch auditing on and off.

Auditing can be turned off by setting the `AUDIT_ENABLED` env var to `false`.

## Repository

### Pull Requests

The repository is configured to only allow updates via Pull Requests, please ensure that you follow the [pull request standards](https://defra.github.io/software-development-standards/processes/pull_requests).

### Dependabot

Dependabot is configured for this repository. You can [find the configuration here](.github/dependabot.yml).

### SonarCloud

SonarCloud is configured for this repository. You can [find the configuration here](./sonar-project.properties).

## Deployments

Deployments are managed by CDP, speak with the engineering team to be briefed on this.

Deployments are conducted automatically for lower environments and manually for prod.

### Secrets and Environment Variables

Both secrets and environment variables are managed by CDP, speak with the engineering team to be briefed on this.

`CDP_UPLOADER_CALLBACK_HMAC_KEY` is a CDP secret, set separately in each environment from `openssl rand -hex 32`. Never reuse a key across environments, or use the dev key from the compose files. Changing it rejects the callbacks of uploads already in progress.

## Demo applications

### DEFRA form test

This test form is used to support integration between the DEFRA Forms platform and the pEPR service. It provides a safe, standalone environment for developers to verify that form submissions (including file uploads) are correctly received and processed by our system.

Having our own dedicated form allows us to:

- Perform integration tests independently of external teams or production forms
- Validate form-to-endpoint communication and end-to-end behaviour
- Debug and iterate in a controlled setting without relying on live forms

To activate the integration, we must provide the DEFRA Forms team with our endpoint so they can configure the test form to send submissions to it.

- name: pEPR test form
- [Link to form](https://forms-designer.test.cdp-int.defra.cloud/library/pepr-test-form)
- All applications will be sent to [ERP service email](mailto:REEXServiceTeam@defra.gov.uk)

## GOV.UK Notify Setup

We use [GOV.UK Notify](https://www.notifications.service.gov.uk/) to send automated emails from the pEPR service.

### Access

- Request to be added to the GOV.UK Notify team account.
- All templates are created and managed in the GOV.UK Notify dashboard.

### Using Templates

- Each email template has a **Template ID**.
- This ID is referenced in code and populated with submission data before sending.
- Placeholders in templates (e.g. `((org_id))`) are replaced at runtime with values from our system, mapped from the form submission data or generated internally (e.g. `org_id` is created when the organisation form is processed).
  See the [GOV.UK Notify personalisation documentation](https://www.notifications.service.gov.uk/using-notify/guidance/personalisation) for details on how placeholders work.

### Development Notes

- API keys are stored securely in CDP — never commit them to the repo. See [Secrets](#secrets) for how to handle them.
- New templates must be created in GOV.UK Notify and their IDs updated in code.
- In non-live mode, only approved recipient email addresses can be used.

## Scripts

#### Mongo performance tests

[Mongo performance test](scripts/mongo-performance-test/README.md) contains set of scripts used for evaluating storing organisation data from form submissions as single nested collection vs 3 separate collection.
These scripts were written and used to finalise the [ADR](https://github.com/DEFRA/epr-re-ex-service/tree/main/docs/architecture/decisions/0012-forms-physical-data-model.md)
