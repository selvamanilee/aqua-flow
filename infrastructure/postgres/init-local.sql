-- Runs once, when the local PostgreSQL volume is created. Production databases are managed by the provider.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS pg_stat_statements;
-- Databases of their own for the automated tests, so that they never touch the development data.
CREATE DATABASE aquaflow_test;
CREATE DATABASE aquaflow_e2e;
