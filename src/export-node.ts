import environment from './environment.ts';
import {ORG_GITHUB_URL} from './service-endpoints.ts';

environment.canAccessScratchAPI = true;

// The version here should be incremented if our traffic pattern ever changes significantly
environment.headers['user-agent'] = `SBDL/1.0 (+${ORG_GITHUB_URL}/sailfish-sbdl)`;

export * from './downloader.ts';
