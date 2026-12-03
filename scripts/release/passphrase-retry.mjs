// A mistyped passphrase is not the end of a ship. The build is downloaded and checked before the
// signature (minutes of work), so the passphrase is asked again — up to ATTEMPTS times — and only
// a wrong passphrase is asked again: any other signing failure stops at once, as before.

export const ATTEMPTS = 5;
const WRONG = 'that passphrase does not open this key'; // release-key.mjs openPrivateKey
const isRetryable = (error) => {
  const msg = String(error?.message || '');
  return msg === WRONG || msg.includes('is locked with a passphrase');
};

/**
 * impure (asks, signs) — sign with a passphrase the person types, asking again on a wrong or empty one.
 * @param {{ask: () => Promise<string>, sign: (passphrase: string) => string[], say: (line: string) => void, attempts?: number}} doors
 * @returns {Promise<string[]>} what `sign` returned
 */
export const signAsking = async ({ ask, sign, say, attempts = ATTEMPTS }) => {
  for (let n = 1; ; n += 1) {
    const passphrase = await ask();
    try {
      return sign(passphrase);
    } catch (error) {
      if (!isRetryable(error) || n >= attempts) throw error;
      say(`   ${error.message} — try again (${attempts - n} left; nothing has to be downloaded or checked again)`);
    }
  }
};
