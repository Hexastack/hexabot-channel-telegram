import type { Config } from 'jest';

const config: Config = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  rootDir: '.',
  testMatch: ['<rootDir>/__tests__/**/*.spec.ts'],
  moduleFileExtensions: ['ts', 'js', 'json'],
  collectCoverageFrom: [
    '<rootDir>/*.ts',
    '<rootDir>/inbound/**/*.ts',
    '<rootDir>/outbound/**/*.ts',
    '<rootDir>/services/**/*.ts',
    '!<rootDir>/jest.config.ts',
  ],
};

export default config;
