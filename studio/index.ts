/**
 * Public entry point of the studio foundation library.
 *
 * Future phases build on these three pillars:
 *  - config:   environment + defaults (GitHub Secrets wired in CI)
 *  - project:  project metadata, render settings, folder conventions
 *  - jobs:     job status machine, execution logs, error reporting
 *  - modules:  registry of all architectural modules
 */
export * from './config';
export * from './project';
export * from './jobs';
export * from './modules';
