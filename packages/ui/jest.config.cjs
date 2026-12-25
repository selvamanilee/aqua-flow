module.exports = {
  testEnvironment: 'node', roots: ['<rootDir>/src'], testRegex: '\\.spec\\.ts$',
  transform: { '^.+\\.tsx?$': ['ts-jest', { tsconfig: { module: 'CommonJS', moduleResolution: 'Node10', ignoreDeprecations: '5.0', target: 'ES2022', jsx: 'react-jsx', esModuleInterop: true, strict: true, skipLibCheck: true, types: ['jest', 'node'] }, diagnostics: true }] },
};
