import convict from 'convict'
import convictFormatWithValidator from 'convict-format-with-validator'

import { convictValidateMongoUri } from '#common/helpers/convict/validate-mongo-uri.js'
import { convictValidateDecemberWasteWindowBound } from '#common/helpers/convict/validate-december-waste-window-bound.js'
import { convictValidateHex256BitKey } from '#common/helpers/convict/validate-hex-256-bit-key.js'

convict.addFormat(convictValidateMongoUri)
convict.addFormat(convictValidateDecemberWasteWindowBound)
convict.addFormat(convictValidateHex256BitKey)
convict.addFormats(convictFormatWithValidator)

const isProduction = process.env.NODE_ENV === 'production'
const isDevelopment = process.env.NODE_ENV !== 'production'
const isTest = process.env.NODE_ENV === 'test'

// Fast test values for eventual consistency retries
const TEST_CONSISTENCY_MAX_RETRIES = 10
const TEST_CONSISTENCY_RETRY_DELAY_MS = 10

// Production-safe defaults for multi-AZ MongoDB w:majority (p99 lag: 100-200ms)
const PRODUCTION_CONSISTENCY_MAX_RETRIES = 20
const PRODUCTION_CONSISTENCY_RETRY_DELAY_MS = 25

const baseConfig = {
  serviceVersion: {
    doc: 'The service version, this variable is injected into your docker container in CDP environments',
    format: String,
    nullable: true,
    default: null,
    env: 'SERVICE_VERSION'
  },
  host: {
    doc: 'The IP address to bind',
    format: 'ipaddress',
    default: '0.0.0.0',
    env: 'HOST'
  },
  port: {
    doc: 'The port to bind',
    format: 'port',
    default: 3001,
    env: 'PORT'
  },
  serviceName: {
    doc: 'Api Service Name',
    format: String,
    default: 'epr-backend'
  },
  awsRegion: {
    doc: 'AWS region',
    format: String,
    default: 'eu-west-2',
    env: 'AWS_REGION'
  },
  s3Endpoint: {
    doc: 'AWS S3 endpoint',
    format: String,
    default: 'http://127.0.0.1:4566',
    env: 'S3_ENDPOINT'
  },
  isProduction: {
    doc: 'If this application running in the production environment',
    format: Boolean,
    default: isProduction
  },
  isDevelopment: {
    doc: 'If this application running in the development environment',
    format: Boolean,
    default: isDevelopment
  },
  isTest: {
    doc: 'If this application running in the test environment',
    format: Boolean,
    default: isTest
  },
  debug: {
    doc: 'Determines which logged events are sent to the console. See: https://github.com/hapijs/hapi/blob/master/API.md#-serveroptionsdebug',
    format: '*',
    default: isTest ? false : { request: ['implementation'] }
  },
  cdpEnvironment: {
    doc: 'The CDP environment the app is running in. With the addition of "local" for local development',
    format: [
      'local',
      'infra-dev',
      'management',
      'dev',
      'test',
      'perf-test',
      'ext-test',
      'prod'
    ],
    default: 'local',
    env: 'ENVIRONMENT'
  },
  audit: {
    isEnabled: {
      doc: 'Is auditing enabled',
      format: Boolean,
      default: true,
      env: 'AUDIT_ENABLED'
    },
    maxPayloadSizeBytes: {
      doc: 'Is auditing enabled',
      format: Number,
      default: 1000000, // 1MB
      env: 'AUDIT_MAX_PAYLOAD_SIZE_BYTES'
    }
  },
  log: {
    isEnabled: {
      doc: 'Is logging enabled',
      format: Boolean,
      default: !isTest,
      env: 'LOG_ENABLED'
    },
    level: {
      doc: 'Logging level',
      format: ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'],
      default: 'info',
      env: 'LOG_LEVEL'
    },
    format: {
      doc: 'Format to output logs in',
      format: ['ecs', 'pino-pretty'],
      default: isProduction ? 'ecs' : 'pino-pretty',
      env: 'LOG_FORMAT'
    },
    redact: {
      doc: 'Log paths to redact',
      format: Array,
      default: isProduction
        ? [
            'http.request.headers.authorization',
            'http.request.headers.cookie',
            'http.response.headers'
          ]
        : []
    }
  },
  mongo: {
    mongoUrl: {
      doc: 'URI for mongodb',
      format: String,
      default: 'mongodb://127.0.0.1:27017',
      env: 'MONGO_URI'
    },
    databaseName: {
      doc: 'database for mongodb',
      format: String,
      default: 'epr-backend',
      env: 'MONGO_DATABASE'
    },
    mongoOptions: {
      retryWrites: {
        doc: 'enable mongo write retries',
        format: Boolean,
        default: false
      },
      readPreference: {
        doc: 'mongo read preference',
        format: [
          'primary',
          'primaryPreferred',
          'secondary',
          'secondaryPreferred',
          'nearest'
        ],
        default: 'secondary'
      }
    },
    eventualConsistency: {
      maxRetries: {
        doc: 'Maximum number of retries when waiting for eventual consistency',
        format: 'nat',
        default: isTest
          ? TEST_CONSISTENCY_MAX_RETRIES
          : PRODUCTION_CONSISTENCY_MAX_RETRIES,
        env: 'MONGO_EVENTUAL_CONSISTENCY_MAX_RETRIES'
      },
      retryDelayMs: {
        doc: 'Delay in milliseconds between eventual consistency retries',
        format: 'nat',
        default: isTest
          ? TEST_CONSISTENCY_RETRY_DELAY_MS
          : PRODUCTION_CONSISTENCY_RETRY_DELAY_MS,
        env: 'MONGO_EVENTUAL_CONSISTENCY_RETRY_DELAY_MS'
      }
    }
  },
  httpProxy: {
    doc: 'HTTP Proxy URL',
    format: String,
    nullable: true,
    default: null,
    env: 'HTTP_PROXY'
  },
  isMetricsEnabled: {
    doc: 'Enable metrics reporting',
    format: Boolean,
    default: isProduction,
    env: 'ENABLE_METRICS'
  },
  isSwaggerEnabled: {
    doc: 'Enable swagger documentation',
    format: Boolean,
    default: isDevelopment,
    env: 'ENABLE_SWAGGER'
  },
  tracing: {
    header: {
      doc: 'CDP tracing header name',
      format: String,
      default: 'x-cdp-request-id',
      env: 'TRACING_HEADER'
    }
  },
  appBaseUrl: {
    doc: 'Backend base URL for callbacks',
    format: String,
    default: 'http://localhost:3001',
    env: 'APP_BASE_URL'
  },
  cdpUploader: {
    url: {
      doc: 'CDP Uploader service URL',
      format: String,
      default: 'http://localhost:7337',
      env: 'CDP_UPLOADER_URL'
    },
    summaryLogsBucket: {
      doc: 'S3 bucket for summary log uploads',
      format: String,
      default: 're-ex-summary-logs',
      env: 'CDP_UPLOADER_S3_BUCKET_SUMMARY_LOGS'
    },
    orsBucket: {
      doc: 'S3 bucket for ORS file uploads',
      format: String,
      default: 're-ex-overseas-sites',
      env: 'CDP_UPLOADER_S3_BUCKET_ORS'
    },
    callbackHmacKey: {
      doc: 'HMAC-SHA256 key for signing CDP Uploader callback URLs; generate with openssl rand -hex 32',
      format: 'hex-256-bit-key',
      sensitive: true,
      default: null,
      env: 'CDP_UPLOADER_CALLBACK_HMAC_KEY'
    }
  },
  regulator: {
    EA: {
      email: {
        doc: 'EA regulator email address',
        format: String,
        default: 'test@ea.gov.uk',
        env: 'REGULATOR_EMAIL_EA'
      }
    },
    NIEA: {
      email: {
        doc: 'NIEA regulator email address',
        format: String,
        default: 'test@niea.gov.uk',
        env: 'REGULATOR_EMAIL_NIEA'
      },
      defraFormsSubmissionEmail: {
        doc: 'NIEA regulator email address configured in external DEFRA form definition',
        format: String,
        default: 'test.defra.forms@niea.gov.uk',
        env: 'REGULATOR_DEFRA_FORMS_EMAIL_NIEA'
      }
    },
    NRW: {
      email: {
        doc: 'NRW regulator email address',
        format: String,
        default: 'test@nrw.gov.uk',
        env: 'REGULATOR_EMAIL_NRW'
      }
    },
    SEPA: {
      email: {
        doc: 'SEPA regulator email address',
        format: String,
        default: 'test@sepa.gov.uk',
        env: 'REGULATOR_EMAIL_SEPA'
      }
    }
  },
  oidc: {
    entraId: {
      oidcWellKnownConfigurationUrl: {
        doc: 'Entra OIDC .well-known configuration URL',
        format: String,
        env: 'ENTRA_OIDC_WELL_KNOWN_URL',
        default:
          'https://login.microsoftonline.com/6f504113-6b64-43f2-ade9-242e05780007/v2.0/.well-known/openid-configuration'
      },
      clientId: {
        doc: 'Admin UI app as audience',
        format: String,
        env: 'ADMIN_UI_ENTRA_CLIENT_ID',
        default: 'test'
      }
    },
    defraId: {
      oidcWellKnownConfigurationUrl: {
        doc: 'The Defra Identity well known URL.',
        format: String,
        default:
          'https://dcidmtest.b2clogin.com/DCIDMTest.onmicrosoft.com/v2.0/.well-known/openid-configuration?p=B2C_1A_CUI_CPDEV_SIGNUPSIGNIN',
        env: 'DEFRA_ID_OIDC_WELL_KNOWN_URL'
      },
      clientId: {
        doc: 'EPR Frontend as audience',
        format: String,
        default: 'dbc093e4-3e78-411d-898d-88e45c1e8bc3',
        env: 'DEFRA_ID_CLIENT_ID'
      }
    }
  },
  roles: {
    serviceMaintainers: {
      doc: 'Stringified object defining user roles',
      format: String,
      env: 'SERVICE_MAINTAINER_EMAILS',
      default: '["me@example.com", "you@example.com"]'
    },
    serviceMaintainersWrite: {
      doc: 'JSON array of admin emails granted the service_maintainer_write tier (admin.read + admin.write + admin.dlq.purge + admin.overseas-site-match-decisions). Empty in production by default; populated for dev/test.',
      format: String,
      env: 'SERVICE_MAINTAINER_WRITE_EMAILS',
      default: '[]'
    },
    support: {
      doc: 'JSON array of admin emails granted the support tier (admin.read only). Empty in production by default; populated for dev/test.',
      format: String,
      env: 'SUPPORT_EMAILS',
      default: '[]'
    }
  },
  packagingRecyclingNotesExternalApi: {
    clientId: {
      doc: 'Client id for external API access',
      format: String,
      default: 'stub-client-id',
      env: 'PACKAGING_RECYCLING_NOTES_EXTERNAL_API_CLIENT_ID'
    },
    jwksUrl: {
      doc: 'Derived JWKS URL for JWT verification',
      format: String,
      default:
        'https://cognito-idp.eu-west-2.amazonaws.com/eu-west-2_ZJcyFKABL/.well-known/jwks.json', // dev
      env: 'PACKAGING_RECYCLING_NOTES_EXTERNAL_API_JWKS_URL'
    }
  },
  regAccredApi: {
    baseUrl: {
      doc: 'Base URL of the Reg Accred (epr-register-enrol-backend) API',
      format: String,
      default: 'http://localhost:3001',
      env: 'REG_ACCRED_API_BASE_URL'
    },
    clientId: {
      doc: 'Client id this service signs Reg Accred requests with',
      format: String,
      default: 'epr-ReEx-Client',
      env: 'REG_ACCRED_API_CLIENT_ID'
    },
    sharedSecret: {
      doc: 'Shared secret this service signs Reg Accred requests with',
      format: String,
      sensitive: true,
      default: '',
      env: 'REG_ACCRED_API_SHARED_SECRET'
    },
    accreditationsPageSize: {
      doc: 'How many accreditations to ask Reg Accred for on each page of GET /v1/accreditations. Reg Accred serves at most 500',
      format: 'nat',
      default: 500,
      env: 'REG_ACCRED_API_ACCREDITATIONS_PAGE_SIZE'
    }
  },
  externalAccreditationSource: {
    doc: 'Where 2027 onwards (external) accreditations are loaded from: REG_ACCRED calls the Reg Accred API, MONGO_STUB_COLLECTION reads the external-accreditations collection. Use MONGO_STUB_COLLECTION wherever Reg Accred is not available',
    format: ['REG_ACCRED', 'MONGO_STUB_COLLECTION'],
    default: 'REG_ACCRED',
    env: 'EXTERNAL_ACCREDITATION_SOURCE'
  },
  featureFlags: {
    devEndpoints: {
      doc: 'Feature Flag: Enable development endpoints',
      format: Boolean,
      default: false,
      env: 'FEATURE_FLAG_DEV_ENDPOINTS'
    },
    reportDataValidation: {
      doc: 'Feature Flag: Block report creation when mandatory summary-log row data is incomplete (PAE-1420)',
      format: Boolean,
      default: false,
      env: 'FEATURE_FLAG_REPORT_DATA_VALIDATION'
    },
    midYearStatusTransition: {
      doc: 'Feature Flag: Full support for a registration that moves from registered-only to accredited part way through a year (PAE-1598)',
      format: Boolean,
      default: false,
      env: 'FEATURE_FLAG_MID_YEAR_STATUS_TRANSITION'
    },
    prnAdminCancellation: {
      doc: 'Feature Flag: Allow an admin to cancel an accepted PRN/PERN (PAE-1823)',
      format: Boolean,
      default: false,
      env: 'FEATURE_FLAG_PRN_ADMIN_CANCELLATION'
    },
    rejectFutureDates: {
      doc: "Feature Flag: Reject a summary log that contains a future date. Off in the journey-test and local stacks, which upload next year's logs ahead of time",
      format: Boolean,
      default: true,
      env: 'FEATURE_FLAG_REJECT_FUTURE_DATES'
    }
  },
  formSubmissionOverrides: {
    doc: 'JSON configuration for form submission field overrides (registrations and accreditations) on migration to epr-organisations',
    format: String,
    default: '{"registrations":[],"accreditations":[],"organisations":[]}',
    env: 'FORM_SUBMISSION_OVERRIDES'
  },
  systemReferencesRequiringOrgIdMatch: {
    doc: 'JSON array of systemReference IDs that require orgId validation during linking to prevent misuse',
    format: String,
    default: '[]',
    env: 'SYSTEM_REFERENCES_REQUIRING_ORG_ID_MATCH'
  },
  govukNotifyApiKeyPath: {
    doc: 'Path to file containing GOV.UK Notify API key (used in development to read secret from file)',
    format: String,
    nullable: true,
    default: null,
    env: 'GOVUK_NOTIFY_API_KEY'
  },
  testOrganisations: {
    doc: 'JSON array of test organisation ids e.g. [500000]',
    format: String,
    default: '[]',
    env: 'TEST_ORGANISATIONS'
  },
  skipTransformingTestOrganisations: {
    doc: 'JSON array of test organisation mongo ids e.g. ["697a3c0e0587e4d4d7f3d533"]',
    format: String,
    default: '[]',
    env: 'TEST_ORGANISATIONS_SKIP_TRANSFORM'
  },
  skipMigratingAccreditations: {
    doc: 'JSON array of accreditation form submission mongo ids to exclude from form data migration, e.g. ["697a10349b947884b8407c7d"]. Used to skip known-orphaned submissions (e.g. those referencing non-existent organisations) that would otherwise retry and fail on every pod restart.',
    format: String,
    default: '[]',
    env: 'MIGRATION_ACCREDITATIONS_SKIP'
  },
  commandQueue: {
    endpoint: {
      doc: 'AWS SQS endpoint for command queue (only set for local development)',
      format: String,
      nullable: true,
      default: null,
      env: 'SQS_ENDPOINT'
    },
    queueName: {
      doc: 'SQS queue name for backend commands',
      format: String,
      default: 'epr_backend_commands',
      env: 'COMMAND_QUEUE_SQS_QUEUE_NAME'
    }
  },
  publicRegister: {
    batchSize: {
      doc: 'Public register generation batch size. This is used for yielding back to event loop',
      format: String,
      default: '100',
      env: 'PUBLIC_REGISTER_BATCH_SIZE'
    },
    s3Bucket: {
      doc: 'S3 bucket for public register generation',
      format: String,
      default: 're-ex-public-register',
      env: 'PUBLIC_REGISTER_S3_BUCKET'
    },
    preSignedUrlExpiry: {
      doc: 'Expiry time in seconds for presigned url',
      format: String,
      default: '3600',
      env: 'PUBLIC_REGISTER_URL_EXPIRY'
    }
  },
  formsSubmissionApi: {
    url: {
      doc: 'Forms Submission API base URL',
      format: String,
      default: 'https://forms-submission-api.local.cdp-int.defra.cloud',
      env: 'FORMS_SUBMISSION_EXTERNAL_API_URL'
    },
    s3Bucket: {
      doc: 'S3 bucket for form file uploads',
      format: String,
      default: 're-ex-form-uploads',
      env: 'FORM_FILE_UPLOADS_S3_BUCKET'
    },
    cognitoClientId: {
      doc: 'Cognito client ID for Forms Submission API',
      format: String,
      default: 'client-id',
      env: 'FORMS_SUBMISSION_EXTERNAL_API_CLIENT_ID'
    },
    cognitoClientSecret: {
      doc: 'Cognito client secret for Forms Submission API',
      format: String,
      default: 'client-secret',
      env: 'FORMS_SUBMISSION_EXTERNAL_API_CLIENT_SECRET'
    },
    cognitoTokenUrl: {
      doc: 'Override Cognito token URL (for local testing with cognito-stub)',
      format: String,
      nullable: true,
      default:
        'https://forms-submission-api.auth.eu-west-2.amazoncognito.com/oauth2/token',
      env: 'FORMS_SUBMISSION_EXTERNAL_API_COGNITO_TOKEN_URL'
    }
  },
  summaryLogReport: {
    batchSize: {
      doc: 'Summary log upload generation batch size. This is used for yielding back to event loop',
      format: String,
      default: '100',
      env: 'SUMMARY_LOG_BATCH_SIZE'
    }
  },
  basicAuth: {
    username: {
      doc: 'Username for Basic Auth access to admin endpoints',
      format: String,
      nullable: true,
      default: '',
      env: 'BASIC_AUTH_USERNAME'
    },
    password: {
      doc: 'Password for Basic Auth access to admin endpoints',
      format: String,
      nullable: true,
      default: '',
      env: 'BASIC_AUTH_PASSWORD'
    }
  },
  openNextYear: {
    doc: 'Serve next year as well as this one, so data for it can be checked before it starts. Refused in prod',
    format: Boolean,
    default: false,
    env: 'OPEN_NEXT_YEAR'
  },
  decemberWaste: {
    windowStart: {
      doc: 'Recurring annual start (inclusive) of the December Waste declaration window, as MM-DDTHH:mm in UK local time (Europe/London), for the accreditation relevant year. The window always closes 31 January the year after relevantYear.',
      format: 'december-waste-window-bound',
      default: '12-01T00:00',
      env: 'DECEMBER_WASTE_WINDOW_START'
    }
  }
}

/**
 * @param {string} cdpEnvironment
 */
const isProd = (cdpEnvironment) => cdpEnvironment === 'prod'

function getConfig(overrides = {}) {
  const cfg = convict(baseConfig)
  cfg.load(overrides)
  cfg.validate({ allowed: 'strict' })

  if (isProd(cfg.get('cdpEnvironment')) && cfg.get('openNextYear')) {
    throw new Error('OPEN_NEXT_YEAR must not be true when ENVIRONMENT is prod')
  }

  if (
    cfg.get('externalAccreditationSource') === 'REG_ACCRED' &&
    !cfg.get('regAccredApi.sharedSecret')
  ) {
    throw new Error(
      'REG_ACCRED_API_SHARED_SECRET must be set when EXTERNAL_ACCREDITATION_SOURCE is REG_ACCRED, its default. Without Reg Accred, set EXTERNAL_ACCREDITATION_SOURCE=MONGO_STUB_COLLECTION'
    )
  }

  return cfg
}

const config = getConfig()

const isProductionEnvironment = () => isProd(config.get('cdpEnvironment'))
const isLocalEnvironment = () => config.get('cdpEnvironment') === 'local'
export { config, getConfig, isLocalEnvironment, isProductionEnvironment }
