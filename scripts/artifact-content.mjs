// Content attestation for unpacked desktop apps: public source blobs and clean build inputs.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { Buffer } from 'node:buffer';

export const sha256Bytes = (bytes) => createHash('sha256').update(bytes).digest('hex');
export const gitBlobSha = (bytes) => createHash('sha1').update(Buffer.concat([Buffer.from(`blob ${bytes.length}\0`), bytes])).digest('hex');

const filesUnder = (root, current = root, out = []) => {
  for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
    const full = path.join(current, entry.name);
    if (entry.isDirectory()) filesUnder(root, full, out);
    else if (entry.isFile()) out.push(path.relative(root, full).split(path.sep).join('/'));
  }
  return out.sort();
};

const BUILT = /^(?:node_modules|dist)\//;
// electron-builder's fileTransformer.js (cleanupPackageJson) strips these metadata keys from
// package.json files when packing into asar/unpacked and re-serializes with 2-space indent.
const IGNORED_PKG_KEYS = new Set([
  'dist', 'gitHead', 'build', 'jspm', 'ava', 'xo', 'nyc', 'eslintConfig',
  'contributors', 'bundleDependencies', 'tags', 'scripts', 'keywords',
]);

/** Deterministic byte output of electron-builder's cleanupPackageJson over a clean package.json. Pure. */
export const cleanedPackageJsonBytes = (rawBytes, isMain = false) => {
  try {
    const data = JSON.parse(rawBytes.toString('utf8'));
    if (!data || typeof data !== 'object' || Array.isArray(data)) return rawBytes;
    const deps = data.dependencies;
    const removeBabel = deps != null && typeof deps === 'object'
      && !Object.getOwnPropertyNames(deps).some((k) => k.startsWith('babel'));
    let changed = false;
    for (const prop of Object.getOwnPropertyNames(data)) {
      if (prop[0] === '_'
        || IGNORED_PKG_KEYS.has(prop)
        || (isMain && prop === 'devDependencies')
        || (!isMain && prop === 'bugs')
        || (removeBabel && prop === 'babel')) {
        delete data[prop];
        changed = true;
      }
    }
    return changed ? Buffer.from(JSON.stringify(data, null, 2)) : rawBytes;
  } catch {
    return rawBytes;
  }
};

const isDependencyPackageJson = (name) => name.startsWith('node_modules/') && name.endsWith('/package.json');

const packageTailOf = (rel) => {
  const idx = rel.lastIndexOf('/node_modules/');
  return idx >= 0 ? `node_modules/${rel.slice(idx + '/node_modules/'.length)}` : rel;
};

const indexReferenceNodeModules = (referenceRoot) => {
  const index = new Map();
  const nmRoot = path.join(referenceRoot, 'node_modules');
  if (!fs.existsSync(nmRoot)) return index;
  for (const rel of filesUnder(nmRoot)) {
    const tail = packageTailOf(`node_modules/${rel}`);
    let list = index.get(tail);
    if (!list) { list = []; index.set(tail, list); }
    list.push(path.join(nmRoot, rel));
  }
  return index;
};

const matchesDependencyFile = (appHash, isPkg, refPath) => {
  const refBytes = fs.readFileSync(refPath);
  if (sha256Bytes(refBytes) === appHash) return true;
  return isPkg && sha256Bytes(cleanedPackageJsonBytes(refBytes, false)) === appHash;
};

/** Compare an app to public source blobs and the clean checkout it was built from. impure (filesystem). */
export const appContentProblems = ({ appRoot, referenceRoot, publicBlobs, publicMainPackageJson = null }) => {
  const problems = [];
  let nmIndex = null;
  for (const name of filesUnder(appRoot)) {
    const bytes = fs.readFileSync(path.join(appRoot, name));
    if (publicBlobs[name]) {
      if (gitBlobSha(bytes) === publicBlobs[name]) continue;
      if (name === 'package.json') {
        const rawMain = publicMainPackageJson
          ?? (fs.existsSync(path.join(referenceRoot, name)) ? fs.readFileSync(path.join(referenceRoot, name)) : null);
        if (rawMain && gitBlobSha(rawMain) === publicBlobs[name]
          && sha256Bytes(bytes) === sha256Bytes(cleanedPackageJsonBytes(rawMain, true))) continue;
      }
      problems.push(`${name}: content is not the public Git blob`);
      continue;
    }
    if (!BUILT.test(name) && name !== 'build/release-notes.md') {
      problems.push(`${name}: not in the public tree or the declared build inputs`);
      continue;
    }
    const appHash = sha256Bytes(bytes);
    const isPkg = isDependencyPackageJson(name);
    const reference = path.join(referenceRoot, name);
    if (fs.existsSync(reference) && matchesDependencyFile(appHash, isPkg, reference)) continue;
    // electron-builder flattens/hoists nested node_modules/<parent>/node_modules/<dep> copies to
    // top-level node_modules/<dep>; allow a match ONLY against a real file at that exact package
    // relative path inside the clean referenceRoot/node_modules tree.
    if (name.startsWith('node_modules/')) {
      if (!nmIndex) nmIndex = indexReferenceNodeModules(referenceRoot);
      const candidates = nmIndex.get(packageTailOf(name)) || [];
      if (candidates.some((candidate) => matchesDependencyFile(appHash, isPkg, candidate))) continue;
    }
    problems.push(fs.existsSync(reference)
      ? `${name}: content differs from the clean build inputs`
      : `${name}: absent from the clean build inputs`);
  }
  return problems;
};

/** Recompute a CI content attestation over the app that actually reached the ship gate. impure. */
export const attestationProblems = ({ appRoot, attestation }) => {
  if (attestation?.schemaVersion !== 1 || !attestation.files || typeof attestation.files !== 'object') return ['content attestation has an unsupported shape'];
  const actual = filesUnder(appRoot);
  const expected = Object.keys(attestation.files).sort();
  const problems = [];
  for (const name of actual.filter((n) => !expected.includes(n))) problems.push(`${name}: absent from the content attestation`);
  for (const name of expected.filter((n) => !actual.includes(n))) problems.push(`${name}: attested but absent from the app`);
  for (const name of actual.filter((n) => expected.includes(n))) {
    const expectedHash = attestation.files[name];
    if (typeof expectedHash !== 'string' || !/^[0-9a-f]{64}$/.test(expectedHash)) problems.push(`${name}: attestation has no full SHA-256`);
    else if (sha256Bytes(fs.readFileSync(path.join(appRoot, name))) !== expectedHash) problems.push(`${name}: content does not match its attestation`);
  }
  return problems;
};

/** SHA-256 rows for one subtree, for cross-package comparison. impure. */
export const contentRows = (root, prefix = '') => Object.fromEntries(filesUnder(root).map((name) => [
  `${prefix}${name}`, sha256Bytes(fs.readFileSync(path.join(root, name))),
]));
