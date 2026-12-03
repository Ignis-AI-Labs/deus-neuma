import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createFileStorage } from '../../backend/services/social-storage.js';
import { uploadMedia as uploadXMedia } from '../../backend/services/social/x-media.js';
import { resolvePostMedia } from '../../backend/services/social/post-media.js';
import { guardOperatorMedia } from '../../backend/services/social/operator-media-guard.js';
import { createPostQueue } from '../../backend/services/social/post-queue.js';
import { approveRefusal } from '../../backend/services/social/approval-seal.js';
import { duePosts } from '../../backend/services/social/queue-rules.js';
import { previewUpdate } from '../../backend/services/social/queue-edit.js';
import { gateAct } from '../../backend/services/act-gate.js';

const WALLET = '0x2222222222222222222222222222222222222222';

describe('Track B — Marketing & Social Security Hardening (Rule 0 real tests)', () => {
  let tmp;

  beforeEach(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'track-b-social-'));
  });

  afterEach(async () => {
    await fs.rm(tmp, { recursive: true, force: true });
  });

  it('blocks path traversal on Weave social storage reads and updates', async () => {
    const dataRoot = path.join(tmp, 'weave');
    const storage = createFileStorage(dataRoot);
    await storage.ensureDirs();
    const secretFile = path.join(tmp, 'secret.json');
    await fs.writeFile(secretFile, JSON.stringify({ secret: 'top-secret' }), 'utf8');

    expect(await storage.getEmanation('../../../secret')).toBeNull();
    expect(await storage.getEmanation('..%2F..%2Fsecret')).toBeNull();
    expect(await storage.updateEmanation('../../../secret', { hacked: true })).toBeNull();
    expect(await storage.getProfile('../../../secret')).toBeNull();
    await expect(storage.saveProfile('../../../secret', { bio: 'x' })).rejects.toThrow(/Invalid profile address/i);

    const stillIntact = JSON.parse(await fs.readFile(secretFile, 'utf8'));
    expect(stillIntact).toEqual({ secret: 'top-secret' });
  });

  it('refuses non-X credentials in uploadXMedia and rejects media on non-X/non-video channels', async () => {
    const linkedinCreds = { accessToken: 'li-secret-bearer', personUrn: 'urn:li:person:123' };
    const up = await uploadXMedia(linkedinCreds, {
      content: Buffer.from([0x89, 0x50, 0x4e, 0x47]),
      contentType: 'image/png',
      filename: 'test.png',
    });
    expect(up.ok).toBe(false);
    expect(up.detail).toMatch(/X OAuth 1\.0a/i);

    const mediaCheck = await resolvePostMedia({ companion: { neumaId: 'rugevil' } }, [{ path: '/tmp/a.png', alt: 'a' }], { channelId: 'linkedin' });
    expect(mediaCheck.ok).toBe(false);
    expect(mediaCheck.detail).toMatch(/not supported on linkedin/i);
  });

  it('blocks arbitrary host files in REST operator media guard (prevents SHA-256 oracle & exfil)', async () => {
    const outside = path.join(tmp, 'outside.png');
    await fs.writeFile(outside, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    const res = await guardOperatorMedia(WALLET, 'x', [{ path: outside, alt: 'leak' }]);
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/outside every folder open/i);
  });

  it('enforces gateAct denial, observe mode, and abort even when mandateCovered is true', async () => {
    const denied = await gateAct({ companion: { neumaId: 'rugevil' } }, {
      server: 'social',
      tool: 'queue_reply_to_x',
      mode: 'ask',
      lanePolicy: { social: { denied: ['queue_reply_to_x'] } },
      mandateCovered: true,
    });
    expect(denied.ok).toBe(false);

    const observed = await gateAct({ companion: { neumaId: 'rugevil' } }, {
      server: 'social',
      tool: 'queue_reply_to_x',
      mode: 'observe',
      lanePolicy: null,
      mandateCovered: true,
    });
    expect(observed.ok).toBe(false);

    const ac = new AbortController();
    ac.abort();
    const aborted = await gateAct({ companion: { neumaId: 'rugevil' } }, {
      server: 'social',
      tool: 'queue_reply_to_x',
      mode: 'ask',
      lanePolicy: null,
      mandateCovered: true,
      signal: ac.signal,
    });
    expect(aborted.ok).toBe(false);
  });

  it('clears stale decidedUnder on edits & manual approvals, blocks placeholder approval/send, ignores sha256 in mediaEqual, and checks mediaSeen on reply approval', async () => {
    const queueFile = path.join(tmp, 'queue.json');
    const q = createPostQueue({ path: queueFile });

    // Placeholder cannot be approved or considered due
    const ph = { id: 'ph-1', channelId: 'x', status: 'draft', placeholder: true, text: 'TBD' };
    expect(approveRefusal(ph, { textSeen: 'TBD' })).toMatch(/placeholder/i);
    expect(duePosts([{ ...ph, status: 'approved' }], Date.now())).toEqual([]);

    // mediaEqual ignores sha256 seal when only scheduledFor changes
    const imgPath = path.join(tmp, 'img.png');
    await fs.writeFile(imgPath, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    const sealedEntry = {
      id: 'q-1',
      channelId: 'x',
      status: 'approved',
      text: 'Hello world',
      scheduledFor: '2026-12-01T10:00:00Z',
      media: [{ path: imgPath, alt: 'AI-generated. a', sha256: 'abc123' }],
    };
    const preview = previewUpdate(sealedEntry, {
      scheduledFor: '2026-12-02T10:00:00Z',
      media: [{ path: imgPath, alt: 'AI-generated. a' }],
    });
    expect(preview.ok).toBe(true);
    expect(preview.resetsApproval).toBe(false);

    // Mandate-approved entry loses decidedUnder on copy edit and on manual re-approval
    const added = await q.add({ channelId: 'x', text: 'First draft', queuedBy: WALLET });
    const app1 = await q.approve(added.id, { decidedBy: WALLET, textSeen: 'First draft', under: 'mnd_1' });
    expect(app1.ok).toBe(true);
    expect(app1.entry.decidedUnder).toBe('mnd_1');

    const upd = await q.update(added.id, { text: 'Revised draft' }, { by: WALLET });
    expect(upd.ok).toBe(true);
    expect(upd.entry.status).toBe('draft');
    expect(upd.entry.decidedUnder).toBeUndefined();

    const app2 = await q.approve(added.id, { decidedBy: WALLET, textSeen: 'Revised draft' });
    expect(app2.ok).toBe(true);
    expect(app2.entry.decidedUnder).toBeUndefined();

    // Reply claim checks mediaSeen seal
    const replyEntry = await q.add({
      channelId: 'x',
      kind: 'reply',
      text: 'Thanks!',
      media: [{ path: imgPath, alt: 'shot' }],
      reply: { toPostId: '123456', toUserId: '999', toUsername: 'alice' },
      queuedBy: WALLET,
    });
    const wrongSeal = await q.claimReplyForSend(replyEntry.id, {
      decidedBy: WALLET,
      textSeen: 'Thanks!',
      mediaSeen: ['wrong-sha'],
    });
    expect(wrongSeal.ok).toBe(false);
    expect(wrongSeal.error).toMatch(/media moved/i);

    const rightSeal = await q.claimReplyForSend(replyEntry.id, {
      decidedBy: WALLET,
      textSeen: 'Thanks!',
      mediaSeen: [replyEntry.media[0].sha256],
    });
    expect(rightSeal.ok).toBe(true);
  });
});
