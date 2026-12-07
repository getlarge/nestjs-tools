import baseConfig from '../../eslint.config.mjs';

export default [
  {
    // Ory Permission Language config loaded by Keto in the integration tests, not library code.
    ignores: ['**/dist', 'test/namespaces.ts'],
  },
  ...baseConfig,
  {
    // Preserve the lint policy this package had in nestjs-ory-integration.
    files: ['**/*.ts'],
    rules: {
      'max-lines-per-function': 'off',
      'max-nested-callbacks': 'off',
    },
  },
  {
    files: ['**/*.json'],
    rules: {
      '@nx/dependency-checks': [
        'error',
        {
          buildTargets: ['build'],
          checkMissingDependencies: true,
          checkObsoleteDependencies: true,
          checkVersionMismatches: true,
          ignoredDependencies: ['@getlarge/base-client-wrapper', '@nestjs/axios', 'axios', 'defekt'],
        },
      ],
    },
    languageOptions: {
      parser: await import('jsonc-eslint-parser'),
    },
  },
];
