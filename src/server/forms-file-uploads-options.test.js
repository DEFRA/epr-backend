import { describe, expect, it } from 'vitest'

import { getConfig } from '#root/config.js'

import { formsFileUploadsOptions } from './server.js'

describe('formsFileUploadsOptions', () => {
  it('reads the S3 client, Forms Submission API and regulator settings from the config', () => {
    expect(
      formsFileUploadsOptions(getConfig({ isDevelopment: false }))
    ).toEqual({
      s3: {
        region: 'eu-west-2',
        endpoint: 'http://127.0.0.1:4566',
        forcePathStyle: false
      },
      formsSubmissionApi: {
        url: 'https://forms-submission-api.local.cdp-int.defra.cloud',
        s3Bucket: 're-ex-form-uploads',
        cognitoClientId: 'client-id',
        cognitoClientSecret: 'client-secret',
        cognitoTokenUrl:
          'https://forms-submission-api.auth.eu-west-2.amazoncognito.com/oauth2/token'
      },
      regulators: expect.objectContaining({
        EA: { email: 'test@ea.gov.uk' }
      })
    })
  })

  it('forces path-style S3 addresses in development', () => {
    expect(
      formsFileUploadsOptions(getConfig({ isDevelopment: true })).s3
        .forcePathStyle
    ).toBe(true)
  })
})
