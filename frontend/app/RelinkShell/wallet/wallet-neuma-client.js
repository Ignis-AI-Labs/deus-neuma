// wallet-neuma-client.js — operator-managed spend policy, key unlock/recovery,
// and pending spend approvals for a house neuma. Extracted from wallet-client.js.
// impure — authed REST to /api/v1/neuma/:id/wallet/* and /api/v1/neuma-auth/*.

import { buildApprovalMessage } from '../../../../core/wallet/spend-policy.js';
import { walletDiscovery } from '../../../services/WalletDiscovery.js';
import { apiCall, authHeadersOrNull } from '../../../utils/http.js';
import { networkStatus } from './wallet-rpc-client.js';

const base = (neumaId) => `/api/v1/neuma/${neumaId}/wallet`;

const refusalText = (err, fallback) =>
  err.message === `${fallback} (${err.http})` ? fallback : err.message;

export const unlockNeumaKey = async (neumaId, password) => {
  try {
    const headers = authHeadersOrNull();
    if (!headers) return { ok: false, error: 'Not authenticated.' };
    await apiCall('POST', '/api/v1/neuma-auth/unlock', { headers, body: { neumaId, password }, errorPrefix: 'Unlock refused.' });
    return { ok: true };
  } catch (err) {
    if (!err.http) return { ok: false, error: 'Could not reach the desk.' };
    return { ok: false, error: refusalText(err, 'Unlock refused.') };
  }
};

export const recoverNeumaKey = async (neumaId, recoveryCodes) => {
  try {
    const headers = authHeadersOrNull();
    if (!headers) return { ok: false, error: 'Not authenticated.' };
    await apiCall('POST', `/api/v1/neuma/${neumaId}/recovery/verify-codes`, { headers, body: { recoveryCodes }, errorPrefix: 'Recovery refused.' });
    return { ok: true };
  } catch (err) {
    if (!err.http) return { ok: false, error: 'Could not reach the desk.' };
    return { ok: false, error: refusalText(err, 'Recovery refused.') };
  }
};

export const resetNeumaKeyPassword = async (neumaId, recoveryCodes, newPassword) => {
  try {
    const headers = authHeadersOrNull();
    if (!headers) return { ok: false, error: 'Not authenticated.' };
    await apiCall('POST', '/api/v1/neuma-auth/reset-password', { headers, body: { neumaId, recoveryCodes, newPassword }, errorPrefix: 'Reset refused.' });
    return { ok: true };
  } catch (err) {
    if (!err.http) return { ok: false, error: 'Could not reach the desk.' };
    return { ok: false, error: refusalText(err, 'Reset refused.') };
  }
};

export const loadWallet = async (neumaId) => {
  try {
    const headers = authHeadersOrNull();
    if (!neumaId || !headers) return null;
    const { network } = await networkStatus();
    return await apiCall('GET', `${base(neumaId)}?network=${encodeURIComponent(network.key)}`, { headers, strictJson: true });
  } catch { return null; }
};

export const loadAllowlist = async (neumaId) => {
  try {
    const headers = authHeadersOrNull();
    if (!neumaId || !headers) return [];
    const body = await apiCall('GET', `${base(neumaId)}/allowlist`, { headers, strictJson: true });
    return body.entries || [];
  } catch { return []; }
};

export const addAllowlistEntry = async (neumaId, address, label) => {
  const headers = authHeadersOrNull();
  if (!headers) return { ok: false, error: 'Not authenticated.' };
  try {
    const body = await apiCall('POST', `${base(neumaId)}/allowlist`, { headers, body: { address, label }, errorPrefix: 'Could not add recipient.' });
    return { ok: true, entries: body.entries };
  } catch (err) {
    if (!err.http) return { ok: false, error: 'Could not reach the platform.' };
    return { ok: false, error: refusalText(err, 'Could not add recipient.') };
  }
};

export const removeAllowlistEntry = async (neumaId, address) => {
  const headers = authHeadersOrNull();
  if (!headers) return { ok: false, error: 'Not authenticated.' };
  try {
    const body = await apiCall('DELETE', `${base(neumaId)}/allowlist`, { headers, body: { address }, errorPrefix: 'Could not remove recipient.' });
    return { ok: true, entries: body.entries };
  } catch (err) {
    if (!err.http) return { ok: false, error: 'Could not reach the platform.' };
    return { ok: false, error: refusalText(err, 'Could not remove recipient.') };
  }
};

export const loadThreshold = async (neumaId) => {
  try {
    const headers = authHeadersOrNull();
    if (!neumaId || !headers) return 0;
    const body = await apiCall('GET', `${base(neumaId)}/threshold`, { headers, strictJson: true });
    return body.thresholdEth ?? 0;
  } catch { return 0; }
};

export const setThreshold = async (neumaId, thresholdEth) => {
  const headers = authHeadersOrNull();
  if (!headers) return { ok: false, error: 'Not authenticated.' };
  try {
    const body = await apiCall('PUT', `${base(neumaId)}/threshold`, { headers, body: { thresholdEth }, errorPrefix: 'Could not set threshold.' });
    return { ok: true, thresholdEth: body.thresholdEth };
  } catch (err) {
    if (!err.http) return { ok: false, error: 'Could not reach the platform.' };
    return { ok: false, error: refusalText(err, 'Could not set threshold.') };
  }
};

export const loadPendingSpends = async (neumaId) => {
  try {
    const headers = authHeadersOrNull();
    if (!neumaId || !headers) return [];
    const body = await apiCall('GET', `${base(neumaId)}/pending`, { headers, strictJson: true });
    return body.requests || [];
  } catch { return []; }
};

export const approvePendingSpend = async (neumaId, request, password) => {
  const address = localStorage.getItem('walletAddress');
  const selected = walletDiscovery.getPreferredProvider();
  const provider = selected ? selected.provider : null;
  if (!provider || !address) return { ok: false, error: 'Connect your operator wallet to sign.' };
  if (!request?.id || !request.to || !request.value || !request.expiry || !request.nonce) {
    return { ok: false, error: 'The pending request is incomplete. Refresh and try again.' };
  }
  const message = buildApprovalMessage({
    neumaId,
    to: request.to,
    value: request.value,
    expiry: request.expiry,
    nonce: request.nonce,
  });
  let signature;
  try {
    signature = await provider.request({ method: 'personal_sign', params: [message, address] });
  } catch {
    return { ok: false, error: 'Signature was rejected.' };
  }

  try {
    const headers = authHeadersOrNull();
    if (!headers) return { ok: false, error: 'Not authenticated.' };
    const body = await apiCall('POST', `${base(neumaId)}/pending/${encodeURIComponent(request.id)}/approve`, {
      headers, body: { signature, password }, errorPrefix: 'The transfer was not approved.',
    });
    return { ok: true, hash: body.hash };
  } catch (err) {
    if (!err.http) return { ok: false, error: 'Could not reach the platform.' };
    return { ok: false, error: refusalText(err, 'The transfer was not approved.') };
  }
};

export const rejectPendingSpend = async (neumaId, requestId, note = '') => {
  try {
    const headers = authHeadersOrNull();
    if (!headers) return { ok: false, error: 'Not authenticated.' };
    await apiCall('POST', `${base(neumaId)}/pending/${encodeURIComponent(requestId)}/reject`, {
      headers, body: note ? { note } : {}, errorPrefix: 'The request was not rejected.',
    });
    return { ok: true };
  } catch (err) {
    if (!err.http) return { ok: false, error: 'Could not reach the platform.' };
    return { ok: false, error: refusalText(err, 'The request was not rejected.') };
  }
};
