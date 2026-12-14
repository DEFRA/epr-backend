import { configDefaults, defineConfig } from 'vitest/config'

import { sharedTestFiles, testFilePatterns } from './.vite/split-test-files.js'

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    env: { EXTERNAL_ACCREDITATION_SOURCE: 'MONGO_STUB_COLLECTION' },
    clearMocks: true,
    hookTimeout: 60000,
    fileParallelism: true,
    maxWorkers: process.env.CI ? 4 : undefined,
    projects: [
      {
        extends: true,
        test: {
          name: 'isolated',
          include: testFilePatterns,
          exclude: [...configDefaults.exclude, ...sharedTestFiles]
        }
      },
      {
        extends: true,
        test: { name: 'shared', isolate: false, include: sharedTestFiles }
      }
    ],
    reporters: process.env.CI
      ? ['default', ['json', { outputFile: 'coverage/test-results.json' }]]
      : ['default'],
    coverage: {
      provider: 'v8',
      reportsDirectory: './coverage',
      reporter: ['text', 'lcov', 'json-summary'],
      include: ['src/**'],
      exclude: [
        ...configDefaults.exclude,
        '.vite/fixtures/**',
        '.vite/helpers/**',
        '**/*.json',
        '**/*.md',
        '**/*.plugin.js',
        '**/*.port.js',
        '**/*.sh',
        '**/*-test-helpers.js',
        '**/*.xlsx',
        '**/.DS_Store',
        '**/types.js',
        'coverage',
        'src/common/hapi-types.js',
        'src/config.js',
        'src/domain/**/model.js',
        'src/domain/**/port.js',
        'src/index.js',
        'src/repositories/**/port.js',
        'src/test/**'
      ],
      thresholds: {
        lines: 100,
        statements: 100,
        branches: 100,
        functions: 100
      }
    },
    globalSetup: ['.vite/global-setup-mongo-binary.js'],
    setupFiles: [
      '.vite/setup-auditing.js',
      '.vite/setup-files.js',
      '.vite/setup-msw.js',
      '.vite/setup-real-timers.js'
    ]
  }
})
