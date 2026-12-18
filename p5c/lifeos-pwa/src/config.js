/**
 * Deployment configuration. No secrets, tokens or n8n/Notion addresses belong here: the gateway holds them.
 * `mode` is set per deployment, never from the UI:
 *   'demo' — synthetic data in this browser only (default in the repository)
 *   'api'  — the Life OS gateway on this same origin (the server's copy of this file sets it)
 */
export const APP_CONFIG = Object.freeze({
  mode: 'demo',
  apiBase: '/api/v1',
  clientVersion: '0.8.0',          // sent as X-LifeOS-Client: pwa/<version>
  contractMajor: 1,                // API contract v1 (claude/Life_OS_PWA_API_Contract_v1.md)
  readTimeoutMs: 15000,
  commandTimeoutMs: 30000,
  timezone: 'Europe/London',
  locale: 'en-GB',
  applicationName: 'Future Self'
});
