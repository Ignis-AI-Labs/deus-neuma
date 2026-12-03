// Operator-side media containment for REST queue edits (PUT /queue/:id, POST /queue/bulk-update).
// Prevents arbitrary host path hashing (SHA-256 oracle) or cross-house image/video exfiltration.
import path from 'path';
import neumaWorkspace from '../../../core/workspace/neuma-workspace.js';
import { mediaLibraryRoot } from '../media-library.js';
import { resolveMediaFile } from './media-source.js';
import { readMediaFile } from './x-media.js';
import { readXMedia } from './x-post-media.js';
import { readVideoHead } from './video-media.js';
import { ownMediaChannel } from './poster-registry.js';

// impure — directories this house's operator may attach media from via REST edits.
export const operatorMediaRoots = async (wallet) => {
  const roots = [mediaLibraryRoot()];
  const lanes = await neumaWorkspace.listNeumaByOwner(wallet).catch(() => []);
  for (const lane of lanes) {
    const base = neumaWorkspace.pathFor(lane.neumaId);
    if (base) roots.push(base, path.join(base, 'cards'), path.join(base, 'art'));
  }
  return roots;
};

// impure — validate and normalize a REST media patch before postQueue.update seals it.
export const guardOperatorMedia = async (wallet, channelId, rawMedia) => {
  if (rawMedia === undefined) return { ok: true, media: undefined };
  if (!Array.isArray(rawMedia)) return { ok: false, error: 'media must be a list of {path, alt}' };
  if (rawMedia.length === 0) return { ok: true, media: [] };
  const video = ownMediaChannel(channelId);
  if (channelId && channelId !== 'x' && !video) {
    return { ok: false, error: `media attachments are not supported on ${channelId}` };
  }
  const roots = await operatorMediaRoots(wallet);
  const resolved = [];
  for (const item of rawMedia) {
    const check = await resolveMediaFile(item?.path, roots);
    if (!check.ok) return { ok: false, error: check.detail };
    const sniff = video ? await readVideoHead(check.path)
      : channelId === 'x' ? await readXMedia(check.path) : await readMediaFile(check.path);
    if (!sniff.ok) return { ok: false, error: sniff.detail };
    resolved.push({ path: check.path, alt: String(item?.alt || '').slice(0, 1000) });
  }
  return { ok: true, media: resolved };
};
