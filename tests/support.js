import { CONNECTOR_VERSION } from '../extension/lib/domain.js';

export const readyHealth = () => ({ version: CONNECTOR_VERSION, runner: 'service-worker', executionProtocol: 1,
  managedBatchWindows: true,
  googleAccess: { 'one.google.com': true, 'myaccount.google.com': true, 'families.google.com': true, 'accounts.google.com': true } });