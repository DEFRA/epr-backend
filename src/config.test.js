import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  config,
  getConfig,
  isLocalEnvironment,
  isProductionEnvironment
} from '#root/config.js'

const NEXT_YEAR_IN_PROD_ERROR =
  'OPEN_NEXT_YEAR must not be true when ENVIRONMENT is prod'

const REG_ACCRED_WITHOUT_SECRET_ERROR =
  'REG_ACCRED_API_SHARED_SECRET must be set when EXTERNAL_ACCREDITATION_SOURCE is REG_ACCRED, its default. Without Reg Accred, set EXTERNAL_ACCREDITATION_SOURCE=MONGO_STUB_COLLECTION'

describe('config', () => {
  describe('cdpUploader.callbackHmacKey', () => {
    it('should refuse to validate without a key', () => {
      const cfg = getConfig()
      cfg.set('cdpUploader.callbackHmacKey', null)

      expect(() => cfg.validate({ allowed: 'strict' })).toThrow(
        'cdpUploader.callbackHmacKey: must be 64 lowercase hex characters'
      )
    })
  })

  describe('opening next year', () => {
    const loadConfig = ({ environment, openNextYear }) => {
      vi.stubEnv('ENVIRONMENT', environment)
      vi.stubEnv('OPEN_NEXT_YEAR', openNextYear)
      vi.resetModules()
      return import('#root/config.js')
    }

    afterEach(() => {
      vi.unstubAllEnvs()
    })

    it('should refuse to load in prod with next year open', async () => {
      await expect(
        loadConfig({ environment: 'prod', openNextYear: 'true' })
      ).rejects.toThrow(NEXT_YEAR_IN_PROD_ERROR)
    })

    it('should load in prod with next year closed', async () => {
      const loaded = await loadConfig({
        environment: 'prod',
        openNextYear: 'false'
      })

      expect(loaded.config.get('openNextYear')).toBe(false)
    })

    it('should load outside prod with next year open', async () => {
      const loaded = await loadConfig({
        environment: 'dev',
        openNextYear: 'true'
      })

      expect(loaded.config.get('openNextYear')).toBe(true)
    })

    it('should refuse to build a prod config with next year open', () => {
      expect(() =>
        getConfig({ cdpEnvironment: 'prod', openNextYear: true })
      ).toThrow(NEXT_YEAR_IN_PROD_ERROR)
    })
  })

  describe('external accreditation source', () => {
    // The test run sets EXTERNAL_ACCREDITATION_SOURCE, and convict lets an
    // env var win over a loaded override
    beforeEach(() => {
      vi.stubEnv('EXTERNAL_ACCREDITATION_SOURCE', undefined)
    })

    afterEach(() => {
      vi.unstubAllEnvs()
    })

    it('should default to Reg Accred when EXTERNAL_ACCREDITATION_SOURCE is not set', () => {
      expect(
        getConfig({ regAccredApi: { sharedSecret: 'secret' } }).get(
          'externalAccreditationSource'
        )
      ).toBe('REG_ACCRED')
    })

    it('should refuse to start loading from Reg Accred by default with no shared secret', () => {
      expect(() => getConfig({ regAccredApi: { sharedSecret: '' } })).toThrow(
        REG_ACCRED_WITHOUT_SECRET_ERROR
      )
    })

    it('should refuse to build a config with an unknown source', () => {
      expect(() =>
        getConfig({ externalAccreditationSource: 'SOMEWHERE_ELSE' })
      ).toThrow('externalAccreditationSource')
    })

    it('should refuse to build a config loading from Reg Accred with no shared secret', () => {
      expect(() =>
        getConfig({
          externalAccreditationSource: 'REG_ACCRED',
          regAccredApi: { sharedSecret: '' }
        })
      ).toThrow(REG_ACCRED_WITHOUT_SECRET_ERROR)
    })

    it('should build a config loading from Reg Accred with a shared secret', () => {
      const cfg = getConfig({
        externalAccreditationSource: 'REG_ACCRED',
        regAccredApi: { sharedSecret: 'secret' }
      })

      expect(cfg.get('externalAccreditationSource')).toBe('REG_ACCRED')
    })

    it('should build a config loading from the stub collection with no shared secret', () => {
      const cfg = getConfig({
        externalAccreditationSource: 'MONGO_STUB_COLLECTION',
        regAccredApi: { sharedSecret: '' }
      })

      expect(cfg.get('regAccredApi.sharedSecret')).toBe('')
    })
  })

  describe('rejecting future dates', () => {
    afterEach(() => {
      vi.unstubAllEnvs()
    })

    it('should reject future dates when FEATURE_FLAG_REJECT_FUTURE_DATES is not set', () => {
      vi.stubEnv('FEATURE_FLAG_REJECT_FUTURE_DATES', undefined)

      expect(getConfig().get('featureFlags.rejectFutureDates')).toBe(true)
    })

    it('should accept future dates when FEATURE_FLAG_REJECT_FUTURE_DATES is false', () => {
      vi.stubEnv('FEATURE_FLAG_REJECT_FUTURE_DATES', 'false')

      expect(getConfig().get('featureFlags.rejectFutureDates')).toBe(false)
    })
  })

  describe('#isProductionEnvironment', () => {
    afterEach(() => {
      config.reset('cdpEnvironment')
    })

    it('should return true when cdpEnvironment is prod', () => {
      config.set('cdpEnvironment', 'prod')

      expect(isProductionEnvironment()).toBe(true)
    })

    it.each([
      'local',
      'infra-dev',
      'management',
      'dev',
      'test',
      'perf-test',
      'ext-test'
    ])('should return false when cdpEnvironment is %s', (env) => {
      config.set('cdpEnvironment', env)

      expect(isProductionEnvironment()).toBe(false)
    })
  })

  describe('#isLocalEnvironment', () => {
    afterEach(() => {
      config.reset('cdpEnvironment')
    })

    it('should return true when cdpEnvironment is local', () => {
      config.set('cdpEnvironment', 'local')

      expect(isLocalEnvironment()).toBe(true)
    })

    it.each([
      'infra-dev',
      'management',
      'dev',
      'test',
      'perf-test',
      'ext-test',
      'prod'
    ])('should return false when cdpEnvironment is %s', (env) => {
      config.set('cdpEnvironment', env)

      expect(isLocalEnvironment()).toBe(false)
    })
  })
})
