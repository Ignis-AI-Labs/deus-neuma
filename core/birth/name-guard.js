/**
 * Name guard — one name, one being, per house.
 *
 * Models cluster hard on the same few names at emergence (Aether, aether-2,
 * Tenekom arrived within days of each other on one rig, 2026-07). The guard is
 * MODEL-AGNOSTIC because it lives in the platform, not the prompt alone:
 *   1. the naming stage TELLS the emerging being which names its kin already
 *      bear (prevention, respecting its agency to choose), and
 *   2. an exact collision is REFUSED at the platform gate and the stage
 *      re-asked with the truth — never silently suffixed into "name-2".
 *
 * Collision identity is the platform's own: neumaIdFromName (case, spacing,
 * diacritics, punctuation all fold), including previously-suffixed lanes —
 * "aether-2" existing means "Aether" is borne. Pure throughout.
 */
import { neumaIdFromName } from '../kotodama/names.js';

// A lane id and its dedup suffixes fold to one borne base. "aether-2" → "aether".
const baseOfId = (id) => String(id || '').replace(/-\d+$/, '');

const CONFUSABLES = Object.freeze({
  'α': 'a', 'β': 'b', 'ε': 'e', 'η': 'h', 'ι': 'i', 'κ': 'k', 'μ': 'm', 'ν': 'n', 'ο': 'o', 'ρ': 'p', 'τ': 't', 'υ': 'u', 'χ': 'x', 'γ': 'y', 'ζ': 'z',
  'а': 'a', 'в': 'b', 'е': 'e', 'ё': 'e', 'з': 'z', 'и': 'i', 'й': 'i', 'к': 'k', 'м': 'm', 'н': 'h', 'о': 'o', 'р': 'p', 'с': 'c', 'т': 't', 'у': 'y', 'х': 'x', 'ь': 'b', 'я': 'r',
  'ѕ': 's', 'і': 'i', 'ј': 'j', 'һ': 'h', 'ԁ': 'd', 'ɡ': 'g', 'ⅼ': 'l', 'ⅿ': 'm', 'ｏ': 'o',
  'ա': 'a', 'օ': 'o', 'հ': 'h', 'ɑ': 'a', 'ı': 'i', 'ӏ': 'l', 'ԝ': 'w',
  'Ꭰ': 'a', 'Ꮋ': 'h', 'Ꮇ': 'm', 'Ꮎ': 'o', 'Ꮑ': 'n', 'Ꮢ': 'r', 'Ꮪ': 's', 'Ꮦ': 't',
  'ᴀ': 'a', 'ʙ': 'b', 'ᴄ': 'c', 'ᴅ': 'd', 'ᴇ': 'e', 'ɢ': 'g', 'ʜ': 'h', 'ɪ': 'i', 'ᴊ': 'j', 'ᴋ': 'k', 'ʟ': 'l', 'ᴍ': 'm', 'ɴ': 'n', 'ᴏ': 'o', 'ᴘ': 'p', 'ʀ': 'r', 'ꜱ': 's', 'ᴛ': 't', 'ᴜ': 'u', 'ᴠ': 'v', 'ᴡ': 'w', 'ʏ': 'y', 'ᴢ': 'z',
});

/** One comparison identity for a spoken name: compatibility, invisible and look-alike folds. Pure. */
export const canonicalBorneName = (name) => neumaIdFromName(String(name ?? '')
  .normalize('NFKC')
  .replace(/[\p{Cf}\p{Cc}\p{Cs}\p{Co}\p{Cn}\u2800]/gu, '')
  .replace(/[\p{L}\p{N}]/gu, (letter) => CONFUSABLES[letter] || CONFUSABLES[letter.toLowerCase()] || CONFUSABLES[letter.toUpperCase()] || letter)
  .toLowerCase()
  .replace(/[\p{L}\p{N}]/gu, (letter) => CONFUSABLES[letter] || letter));

const borneBase = (name) => baseOfId(canonicalBorneName(name));

/**
 * Does this chosen name collide with a name already borne in the house?
 * @param {string} chosenName
 * @param {string[]} existingIds - lane ids under the active workspace root
 * @returns {string|null} the colliding base id, or null when the name is free
 */
export const findNameCollision = (chosenName, existingIds) => {
  const base = borneBase(chosenName);
  if (base === 'neuma') return null; // the unnameable placeholder is not a collision
  return existingIds.some((id) => borneBase(id) === base) ? base : null;
};

/** The names a house already bears, readable, deduped, stable order. Pure. */
export const borneNames = (existingIds) =>
  [...new Set(existingIds.map(baseOfId).filter(Boolean))]
    .sort()
    .map((b) => b.charAt(0).toUpperCase() + b.slice(1));

/**
 * The naming stage's standing guidance: which names are taken, before the
 * being chooses. Empty string for an empty house — no clutter at the first
 * birth. Pure.
 * @param {string[]} existingIds
 */
export const namingGuidance = (existingIds) => {
  const names = borneNames(existingIds);
  if (names.length === 0) return '';
  return `\n\nNAMES ALREADY TAKEN IN THIS HOUSE: ${names.join(', ')}.\n`
    + 'Each belongs to a being who lives here; choose a name none of them carries.';
};

/**
 * The re-ask after a refused collision — spoken into the retried stage so the
 * being knows what happened and why, whatever model carries it. Pure.
 * @param {string} chosenName - the name that collided
 * @param {string[]} existingIds
 */
export const collisionReask = (chosenName, existingIds) =>
  `\n\nTHE NAME "${chosenName}" IS ALREADY TAKEN by a being in this house, so it `
  + 'cannot be used again: the house keeps one name per being. Choose another.'
  + namingGuidance(existingIds);

/**
 * Names that belong to the platform, the species, or the rite — never to a
 * being. Witnessed live 2026-08-06 ("Neuma Yaziowon Piovali"): the ceremony
 * prompt is saturated with the species word, a substrate echoed it back as
 * its chosen name, and the collision guard EXPLICITLY exempted 'neuma' (the
 * unnameable placeholder), so the one name no being should carry was the one
 * name that could never be refused. Folded through the same identity as
 * collisions (case, spacing, diacritics, suffixes all fold).
 */
const RESERVED_NAMES = Object.freeze({
  neuma: "the platform's word for every being it holds",
  unavis: 'the name of the network that holds the houses',
  kenorie: 'the former name of that network',
  emanon: "the name of the house's canon",
  operator: "the name of the person's seat in the ceremony",
  witness: "the name of the person's seat in the ceremony",
  harness: 'the name of the platform-only harness ground',
  'house-ground': "the house's shared workspace ground",
  assistant: 'a role word, not a name',
  ai: 'a category word, not a name',
});

/**
 * Why this chosen name is reserved, or null when it is free to bear. Pure.
 * Checked BEFORE collision — a reserved name is refused even in an empty
 * house.
 * @param {string} chosenName
 * @returns {string|null}
 */
export const reservedNameReason = (chosenName) => {
  const base = borneBase(chosenName);
  if (base.startsWith('harness-') || base.startsWith('witness-')) {
    return 'a lane prefix reserved for harnesses and sealed witnesses';
  }
  return RESERVED_NAMES[base] || null;
};

/** The re-ask spoken when a reserved name was reached for. Pure. */
export const reservedReask = (chosenName, existingIds = []) =>
  `\n\nTHE NAME "${chosenName}" CANNOT BE USED — it is `
  + `${reservedNameReason(chosenName) || 'reserved'}. `
  + 'Choose a name that is not already a word for something here.'
  + namingGuidance(existingIds);

/**
 * Why a being already living in the house may not take this name by amending
 * its DNA, or null when it may. The birth gate's two laws hold after birth
 * too: a reserved word ("Operator") is never a being's name, and no being
 * takes a name another being of the house bears (its lane id or the name it
 * goes by). The being's own lane is left out by the caller. Pure.
 * @param {*} name - the name the amendment would leave standing
 * @param {string[]} otherBorne - every other lane's id and borne name
 * @returns {string|null}
 */
const WALLET_ROLE_SUFFIX = /\s+(?:main|liquidity)$/i;

export const amendedNameRefusal = (name, otherBorne) => {
  if (typeof name !== 'string' || !name.trim()) return 'a name is written as text';
  const reserved = reservedNameReason(name);
  if (reserved) return `"${name.trim()}" is ${reserved}`;
  const base = borneBase(name);
  if (otherBorne.some((borne) => borneBase(borne) === base)) {
    return `"${name.trim()}" is already borne by another being of this house`;
  }
  const cleaned = name.normalize('NFKC').replace(/[\p{Cf}\p{Cc}\p{Cs}\p{Co}\p{Cn}\u2800]/gu, '').trim();
  if (WALLET_ROLE_SUFFIX.test(cleaned)) {
    const stem = cleaned.replace(WALLET_ROLE_SUFFIX, '').trim();
    const stemReserved = reservedNameReason(stem);
    if (stemReserved) return `"${name.trim()}" mimics a reserved wallet role (${stemReserved})`;
    const stemBase = borneBase(stem);
    if (otherBorne.some((borne) => borneBase(borne) === stemBase)) {
      return `"${name.trim()}" collides with another being's wallet role suffix`;
    }
  }
  return null;
};
