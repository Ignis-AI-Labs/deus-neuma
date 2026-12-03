import crypto from 'node:crypto';
import { types as utilTypes } from 'node:util';

const SHA256 = /^[a-f0-9]{64}$/;
const AUTHORITY_DOMAIN = /^[a-z0-9][a-z0-9.-]{0,127}$/;
export const PLAIN_DATA_LIMITS = Object.freeze({
  maxDepth: 64,
  maxNodes: 250_000,
  maxStringBytes: 8 * 1024 * 1024,
  maxKeyBytes: 64 * 1024,
  maxOutputBytes: 32 * 1024 * 1024,
  rejectAliases: true,
});

const boundedOptions = (input = {}) => {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('plain-data options must be a trusted object');
  }
  const options = {
    ...PLAIN_DATA_LIMITS,
    field: '$',
    rejectKey: null,
    rejectString: null,
    ...input,
  };
  for (const name of [
    'maxDepth', 'maxNodes', 'maxStringBytes', 'maxKeyBytes', 'maxOutputBytes',
  ]) {
    const minimum = name === 'maxDepth' ? 0 : 1;
    if (!Number.isSafeInteger(options[name]) || options[name] < minimum) {
      throw new Error(`plain-data ${name} must be a safe integer at least ${minimum}`);
    }
  }
  if (typeof options.field !== 'string' || !options.field) {
    throw new Error('plain-data field must be a nonempty string');
  }
  if (typeof options.rejectAliases !== 'boolean') {
    throw new Error('plain-data rejectAliases must be boolean');
  }
  if (options.rejectKey !== null && typeof options.rejectKey !== 'function') {
    throw new Error('plain-data rejectKey must be a function');
  }
  if (options.rejectString !== null && typeof options.rejectString !== 'function') {
    throw new Error('plain-data rejectString must be a function');
  }
  return options;
};

const MAX_INT = Number.MAX_SAFE_INTEGER;

const encodeValidatedString = (value, field, maxBytes, needJsonBytes) => {
  if (!value.isWellFormed()) throw new Error(`${field} contains an unpaired surrogate`);
  if (maxBytes < MAX_INT && (value.length * 3 > maxBytes || value.length > maxBytes)) {
    if (Buffer.byteLength(value, 'utf8') > maxBytes) return null;
  }
  const encoded = JSON.stringify(value);
  const jsonBytes = needJsonBytes ? Buffer.byteLength(encoded, 'utf8') : encoded.length;
  return { encoded, jsonBytes };
};

const reflectContainer = (value, field) => {
  let proxy;
  try {
    proxy = utilTypes.isProxy(value);
  } catch {
    throw new Error(`${field} refused plain-data proxy inspection`);
  }
  if (proxy) throw new Error(`${field} must be a data-only non-Proxy container`);
  let array;
  let prototype;
  try {
    array = Array.isArray(value);
    prototype = Reflect.getPrototypeOf(value);
  } catch {
    throw new Error(`${field} refused plain-data prototype inspection`);
  }
  if (array ? prototype !== Array.prototype
    : prototype !== Object.prototype && prototype !== null) {
    throw new Error(`${field} must be an Array or plain/null-prototype record`);
  }
  let keys;
  let descriptors;
  try {
    keys = Reflect.ownKeys(value);
    descriptors = keys.map((key) => Reflect.getOwnPropertyDescriptor(value, key));
  } catch {
    throw new Error(`${field} refused plain-data own-property inspection`);
  }
  const entries = [];
  let length = null;
  for (let index = 0; index < keys.length; index += 1) {
    const key = keys[index];
    const descriptor = descriptors[index];
    if (typeof key !== 'string') throw new Error(`${field} contains a symbol key`);
    if (!descriptor || !('value' in descriptor)) {
      throw new Error(`${field} properties must be own data descriptors`);
    }
    if (array && key === 'length') length = descriptor.value;
    else {
      if (!descriptor.enumerable) {
        throw new Error(`${field} properties must be enumerable data values`);
      }
      entries.push({ key, value: descriptor.value });
    }
  }
  if (array && (!Number.isSafeInteger(length) || length < 0 || entries.length !== length
    || entries.some(({ key }, index) => key !== String(index)))) {
    throw new Error(`${field} contains a sparse or non-JSON array`);
  }
  return { array, entries };
};


const rejection = (policy, value, field) => {
  const reason = policy?.(value, field);
  if (reason) throw new Error(`${field} ${typeof reason === 'string' ? reason : 'is rejected'}`);
};

// `emit` receives the canonical text in order, a whole token at a time (null: walk only). The hash is fed as the
// walk goes, so hashing never builds the whole text as one string.
const inspectPlainData = (root, input, emit, collectContainers = false) => {
  const options = boundedOptions(input);
  const boundedOutput = options.maxOutputBytes < MAX_INT;
  const stack = [{ kind: 'value', value: root, depth: 0, field: options.field }];
  const active = new WeakSet();
  const observed = new WeakSet();
  const containers = collectContainers ? [] : null;
  let scheduledNodes = 1;
  let outputBytes = 0;
  const append = (text, bytes = text.length) => {
    if (boundedOutput) {
      if (bytes > options.maxOutputBytes - outputBytes) {
        throw new Error(`${options.field} exceeds the plain-data UTF-8 output limit`);
      }
      outputBytes += bytes;
    }
    if (emit) emit(text);
  };
  const appendEncoded = (encoded, bytes, suffix = '') => {
    if (boundedOutput) {
      if (bytes + suffix.length > options.maxOutputBytes - outputBytes) {
        throw new Error(`${options.field} exceeds the plain-data UTF-8 output limit`);
      }
      outputBytes += bytes + suffix.length;
    }
    if (emit) {
      emit(encoded);
      if (suffix) emit(suffix);
    }
  };
  while (stack.length) {
    const frame = stack.pop();
    if (frame.kind === 'leave') {
      active.delete(frame.value);
      continue;
    }
    if (frame.kind === 'token') {
      append(frame.text);
      continue;
    }
    if (frame.kind === 'key') {
      appendEncoded(frame.encoded, frame.jsonBytes, ':');
      continue;
    }
    const { value, depth, field } = frame;
    if (depth > options.maxDepth) throw new Error(`${field} exceeds the plain-data depth limit`);
    if (value === null) append('null');
    else if (typeof value === 'string') {
      const checked = encodeValidatedString(value, field, options.maxStringBytes, boundedOutput);
      if (!checked) throw new Error(`${field} exceeds the plain-data string limit`);
      rejection(options.rejectString, value, field);
      appendEncoded(checked.encoded, checked.jsonBytes);
    } else if (typeof value === 'boolean') append(value ? 'true' : 'false');
    else if (typeof value === 'number') {
      if (!Number.isFinite(value)) throw new Error(`${field} must be a finite JSON number`);
      append(JSON.stringify(value));
    } else if (typeof value !== 'object') {
      throw new Error(`${field} is not an RFC 8785 JSON value`);
    } else {
      if (active.has(value)) throw new Error(`${field} contains a cycle`);
      if (observed.has(value) && options.rejectAliases) {
        throw new Error(`${field} contains a shared-object alias`);
      }
      const reflected = reflectContainer(value, field);
      observed.add(value);
      active.add(value);
      if (containers) containers.push({ value, field });
      scheduledNodes += reflected.entries.length;
      if (scheduledNodes > options.maxNodes) {
        throw new Error(`${options.field} exceeds the plain-data node limit`);
      }
      if (reflected.entries.length && depth >= options.maxDepth) {
        throw new Error(`${field} exceeds the plain-data depth limit`);
      }
      const entries = reflected.array ? reflected.entries : reflected.entries.map((entry) => {
        const keyField = `${field}.${entry.key}`;
        const checked = encodeValidatedString(entry.key, `${field} key`, options.maxKeyBytes, boundedOutput);
        if (!checked) throw new Error(`${field} contains an oversized JSON key`);
        rejection(options.rejectKey, entry.key, keyField);
        return { ...entry, field: keyField, encoded: checked.encoded, jsonBytes: checked.jsonBytes };
      }).sort((left, right) => left.key < right.key ? -1 : left.key > right.key ? 1 : 0);
      append(reflected.array ? '[' : '{');
      stack.push({ kind: 'leave', value });
      stack.push({ kind: 'token', text: reflected.array ? ']' : '}' });
      for (let index = entries.length - 1; index >= 0; index -= 1) {
        const entry = entries[index];
        stack.push({
          kind: 'value',
          value: entry.value,
          depth: depth + 1,
          field: reflected.array ? `${field}[${index}]` : entry.field,
        });
        if (!reflected.array) {
          stack.push({ kind: 'key', encoded: entry.encoded, jsonBytes: entry.jsonBytes });
        }
        if (index > 0) stack.push({ kind: 'token', text: ',' });
      }
    }
  }
  return { containers };
};

export const assertBoundedPlainData = (value, options = {}) => {
  inspectPlainData(value, options, null);
  return value;
};

export const canonicalJson = (value, options = {}) => {
  const parts = [];
  inspectPlainData(value, options, (text) => parts.push(text));
  return parts.join('');
};

// The same digest as hashing canonicalJson's text, fed in pieces of about 64 KB: every emitted token is whole (no
// surrogate pair is ever split), so the UTF-8 bytes are exactly the joined text's.
const HASH_CHUNK = 64 * 1024;
export const canonicalSha256 = (value, options = {}) => {
  const hash = crypto.createHash('sha256');
  let pending = '';
  inspectPlainData(value, options, (text) => {
    pending += text;
    if (pending.length >= HASH_CHUNK) { hash.update(pending, 'utf8'); pending = ''; }
  });
  if (pending) hash.update(pending, 'utf8');
  return hash.digest('hex');
};

export const canonicalAuthoritySha256 = (
  value,
  { domain, schemaVersion, ...options },
) => {
  if (typeof domain !== 'string' || !AUTHORITY_DOMAIN.test(domain)) {
    throw new Error('canonical authority domain is invalid');
  }
  if (!Number.isSafeInteger(schemaVersion) || schemaVersion < 1 || schemaVersion > 0xffffffff) {
    throw new Error('canonical authority schemaVersion must be a positive uint32');
  }
  return canonicalSha256({ domain, schemaVersion, value }, options);
};

export const isSha256 = (value) => typeof value === 'string' && SHA256.test(value);

export const deepFreezePlainData = (value, options = {}) => {
  const { containers } = inspectPlainData(value, options, null, true);
  for (let index = containers.length - 1; index >= 0; index -= 1) {
    const container = containers[index];
    try {
      Object.freeze(container.value);
    } catch {
      throw new Error(`${container.field} refused plain-data freezing`);
    }
  }
  return value;
};

// The non-mutating rebuild variant of deepFreezePlainData: returns frozen
// copies and leaves the input graph untouched.
export const freezeJson = (value) => {
  if (Array.isArray(value)) return Object.freeze(value.map(freezeJson));
  if (value && typeof value === 'object') {
    return Object.freeze(Object.fromEntries(
      Object.entries(value).map(([key, child]) => [key, freezeJson(child)]),
    ));
  }
  return value;
};