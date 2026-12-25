const base = {
  testEnvironment: 'node', rootDir: __dirname, moduleFileExtensions: ['ts', 'js', 'json'],
  transform: { '^.+\\.ts$': ['ts-jest', { tsconfig: 'tsconfig.json', diagnostics: false, transpilation: true }] },
};
module.exports = {
  projects: [
    { ...base, displayName: 'unit', testMatch: ['<rootDir>/src/**/*.spec.ts'], setupFiles: ['<rootDir>/test/env.ts'] },
    { ...base, displayName: 'integration', testMatch: ['<rootDir>/test/**/*.int.spec.ts'], setupFiles: ['<rootDir>/test/env.ts'], setupFilesAfterEnv: ['<rootDir>/test/timeout.ts'], globalSetup: '<rootDir>/test/global-setup.ts' },
  ],
};
