/**
 * The REO pack (skills-packs/reo) ships the `reo` skill and the loop's law beside it: installed through the REAL plugin
 * installer into a REAL temp skills root (RULE 0) — the path boot seeding walks — and found by the real skill search for
 * the words an operator uses when something keeps failing or should be faster.
 */
import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { describe, expect, it } from 'vitest';
import { createTempDir } from '../helpers/temp-fs.js';
import { installPlugin } from '../../core/skills/plugin-install.js';
import { createSkillService } from '../../backend/services/skill-service.js';
import { listPacks } from '../../backend/services/skill-packs.js';
import { searchSkills } from '../../backend/services/skill-tool.js';
import { REO_TOOLS } from '../../backend/services/reo/reo-being-tools.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PACK_DIR = path.resolve(__dirname, '../../skills-packs/reo');
const REPO_PACKS = path.resolve(__dirname, '../../skills-packs');

describe('the REO skill pack', () => {
  it('is discoverable from the real skills-packs root', async () => {
    expect((await listPacks(REPO_PACKS)).find((p) => p.manifest.name === 'reo')?.manifest.version).toBeTruthy();
  });

  it('installs through the real installer with its law beside it, and the search lands on it', async () => {
    const root = await createTempDir('reo-pack');
    const report = await installPlugin(PACK_DIR, root);
    expect(report.installed.map((i) => i.name)).toEqual(['reo']);
    expect(await fs.readFile(path.join(root, 'reo', 'REO.md'), 'utf8')).toMatch(/^# REO — the Refinement, Efficiency and Optimization loop/);
    // Beside other packs, so the search has neighbours to choose among.
    await installPlugin(path.join(REPO_PACKS, 'teamwork'), root);
    await installPlugin(path.join(REPO_PACKS, 'documents'), root);
    const skills = await createSkillService(root).listSkills();
    expect(skills.map((s) => s.name)).toEqual(expect.arrayContaining(['team-project', 'pdf']));
    for (const query of ['reo', 'refine', 'optimize', 'why does this keep failing']) expect(searchSkills(skills, query)[0]?.name, query).toBe('reo');
  });

  it('names every REO tool, the law, and the moves', async () => {
    const root = await createTempDir('reo-pack-body');
    await installPlugin(PACK_DIR, root);
    const { body } = await createSkillService(root).getSkill('reo');
    for (const t of REO_TOOLS) expect(body).toContain(t.name);
    expect(body).toMatch(/REO\.md/);
    expect(body).toMatch(/system\/tool_search/);
    for (const move of ['CLASSIFY', 'SPLIT', 'STABILIZE', 'REFINE', 'CHANGE PERSPECTIVE', 'ACCELERATE', 'WATCH']) expect(body).toContain(move);
  });
});
