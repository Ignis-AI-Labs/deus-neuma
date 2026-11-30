/**
 * BM25 Search Engine — Pure function implementation
 *
 * No external dependencies. Provides keyword-based search to complement
 * TF-IDF vector search. Combined via Reciprocal Rank Fusion (RRF).
 */

const K1 = 1.5;
const B = 0.75;

const nullDict = () => Object.create(null);

const SUFFIX_RULES = Object.freeze([
  [/ications?$/, 'ic'],
  [/izations?$/, 'iz'],
  [/ations?$/, ''],
  [/ments?$/, ''],
  [/ness$/, ''],
  [/ities$/, ''],
  [/ity$/, ''],
  [/ings?$/, ''],
  [/ied$/, 'y'],
  [/ies$/, 'y'],
  [/ers?$/, ''],
  [/ed$/, ''],
  [/ly$/, ''],
  [/es$/, ''],
  [/s$/, ''],
]);

/**
 * Lightweight zero-dependency English morphological stemmer for ordinary alphabetic words.
 * Identifiers carrying digits, underscores, or hyphens (`EIP-191`, `io_uring`, `5432`)
 * pass through untouched. Pure.
 * @param {string} word
 * @returns {string}
 */
export const stemToken = (word) => {
  if (typeof word !== 'string' || word.length < 4 || !/^[a-z]+$/.test(word)) return word;
  for (const [re, rep] of SUFFIX_RULES) {
    if (re.test(word)) {
      const candidate = word.replace(re, rep);
      if (candidate.length >= 3) return candidate;
    }
  }
  return word;
};

/**
 * Tokenize a string into lowercase Unicode-aware word tokens, stripping
 * surrounding/intervening punctuation while preserving hyphenated/underscored
 * identifiers and numbers (e.g. `EIP-191`, `io_uring`, `5432`, `café`).
 * Emits both the exact token and (when distinct) a `~stem` token so exact matches
 * keep maximum weight while morphological paraphrases still retrieve cleanly. Pure.
 * @param {string} text - Input text
 * @returns {string[]} Array of lowercase tokens + stems
 */
const tokenize = (text) => {
  const raw = (String(text || '').toLowerCase().match(/[\p{L}\p{N}]+(?:['_-][\p{L}\p{N}]+)*/gu) || [])
    .filter((w) => w.length > 1);
  const out = [];
  for (const w of raw) {
    out.push(w);
    const s = stemToken(w);
    if (s !== w) out.push(`~${s}`);
  }
  return out;
};

/**
 * Create a BM25 index from an array of documents. Uses null-prototype dicts for
 * `tf`/`df`/`idf` so keys like `"constructor"` or `"__proto__"` never collide
 * with `Object.prototype`. Pure.
 * @param {Array<{id: any, text: string}>} documents - Documents to index (id + text)
 * @returns {Readonly<{docs: Array, avgDL: number, idf: Object, df: Object, docCount: number}>} Frozen BM25 index
 */
export const createBM25Index = (documents) => {
  if (!documents || documents.length === 0) {
    return Object.freeze({ docs: [], avgDL: 0, idf: Object.freeze(nullDict()), df: Object.freeze(nullDict()), docCount: 0 });
  }

  // Build term frequencies per document — skip invalid documents
  const validDocs = documents.filter((doc) => doc && typeof doc.text === 'string' && doc.id != null);
  if (validDocs.length === 0) {
    return Object.freeze({ docs: [], avgDL: 0, idf: Object.freeze(nullDict()), df: Object.freeze(nullDict()), docCount: 0 });
  }

  const docs = validDocs.map((doc) => {
    const tokens = tokenize(doc.text);
    const tf = nullDict();
    for (const token of tokens) {
      tf[token] = (tf[token] || 0) + 1;
    }
    return { id: doc.id, tf, length: tokens.length, meta: doc };
  });

  const docCount = docs.length;
  const avgDL = docs.reduce((sum, d) => sum + d.length, 0) / docCount;

  // Compute IDF: log((N - df + 0.5) / (df + 0.5) + 1)
  const df = nullDict();
  for (const doc of docs) {
    for (const term of Object.keys(doc.tf)) {
      df[term] = (df[term] || 0) + 1;
    }
  }

  const idf = nullDict();
  for (const [term, freq] of Object.entries(df)) {
    idf[term] = Math.log((docCount - freq + 0.5) / (freq + 0.5) + 1);
  }

  // `df` rides so appendBM25Doc can update document frequencies without
  // re-tokenizing the whole corpus (harness-friction-map T2).
  return Object.freeze({ docs, avgDL, idf, df, docCount });
};

/**
 * Append ONE document to an existing BM25 index — the incremental lane of
 * createBM25Index (harness-friction-map T2). Corpus-global stats update
 * without re-tokenizing any old document: avgDL is a running mean, df gains
 * only the new doc's terms, and idf recomputes over the vocabulary in memory
 * (its N moved, so every term's idf shifts — the recompute is O(vocab), not
 * O(corpus text)). Pure: returns a NEW frozen index, input untouched.
 * @param {Object} index - a createBM25Index/appendBM25Doc result
 * @param {{id: any, text: string}} doc - the document to append
 * @returns {Readonly<{docs: Array, avgDL: number, idf: Object, df: Object, docCount: number}>}
 */
export const appendBM25Doc = (index, doc) => {
  if (!index || doc == null || typeof doc.text !== 'string' || doc.id == null) return index;
  if (index.docCount === 0) return createBM25Index([doc]);
  const tokens = tokenize(doc.text);
  const tf = nullDict();
  for (const token of tokens) tf[token] = (tf[token] || 0) + 1;
  const docs = [...index.docs, { id: doc.id, tf, length: tokens.length, meta: doc }];
  const docCount = docs.length;
  const avgDL = (index.avgDL * index.docCount + tokens.length) / docCount;
  // An index built before `df` rode still appends correctly: its document
  // frequencies re-derive from the stored per-doc tf maps (key walks, never
  // re-tokenization).
  const df = nullDict();
  if (index.df) {
    for (const [term, freq] of Object.entries(index.df)) df[term] = freq;
  } else {
    for (const d of index.docs) for (const term of Object.keys(d.tf)) df[term] = (df[term] || 0) + 1;
  }
  for (const term of Object.keys(tf)) df[term] = (df[term] || 0) + 1;
  const idf = nullDict();
  for (const [term, freq] of Object.entries(df)) {
    idf[term] = Math.log((docCount - freq + 0.5) / (freq + 0.5) + 1);
  }
  return Object.freeze({ docs, avgDL, idf, df, docCount });
};

/**
 * Search a BM25 index with a query string.
 * @param {Object} index - BM25 index from createBM25Index
 * @param {string} query - Search query
 * @param {number} [limit=10] - Maximum results to return
 * @returns {Array<{id: any, score: number, meta: Object}>} Scored results, sorted by relevance
 */
export const bm25Search = (index, query, limit = 10) => {
  if (!index || index.docCount === 0 || !(index.avgDL > 0) || !query) return [];

  const queryTokens = tokenize(query);
  if (queryTokens.length === 0) return [];

  const results = [];

  for (const doc of index.docs) {
    let score = 0;

    for (const token of queryTokens) {
      const tf = Object.hasOwn(doc.tf, token) ? doc.tf[token] : 0;
      if (tf === 0) continue;

      const idfVal = Object.hasOwn(index.idf, token) ? index.idf[token] : 0;
      const numerator = tf * (K1 + 1);
      const denominator = tf + K1 * (1 - B + B * (doc.length / index.avgDL));
      score += idfVal * (numerator / denominator);
    }

    if (score > 0) {
      results.push({ id: doc.id, score, meta: doc.meta });
    }
  }

  results.sort((a, b) => b.score - a.score);
  return results.slice(0, limit);
};

