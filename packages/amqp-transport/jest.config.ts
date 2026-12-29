module.exports = {
  displayName: 'nestjs-tools-amqp-transport',
  preset: '../../jest.preset.js',
  testEnvironment: 'node',
  transformIgnorePatterns: ['^(?!.*/node_modules/promise-breaker/).*/node_modules/'],
  transform: {
    // Manager 5's CommonJS entry point requires the ESM-only promise-breaker 7.
    '/node_modules/promise-breaker/.+\\.js$': '<rootDir>/../../tools/jest/esm-to-cjs.transformer.js',
    '^.+\\.[tj]s$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.spec.json' }],
  },
  moduleFileExtensions: ['ts', 'js', 'html'],
  coverageDirectory: '../../coverage/packages/amqp-transport',
  coverageThreshold: {
    global: {
      statements: 40,
      branches: 25,
      functions: 30,
      lines: 40,
    },
  },
};
