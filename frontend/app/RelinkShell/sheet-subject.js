// sheet-subject — WHOSE record the RECORD window shows (Design note, 2026-11-23: […]).
// Looking is not linking. The window used to read the being linked into the stream, so opening another member's sheet had to
// switch the stream to them first. Now a door that opens someone's sheet names them here, and the window reads this; the stream
// is left exactly as it was. With nobody named (the window opened from the dock), it shows the one in the stream, as before.
// One tiny store: the HOUSE window and the RECORD window are two trees that never meet.
import { useSyncExternalStore } from 'react';

const listeners = new Set();
let subject = null;

/**
 * impure — name whose record to show, or null for […].
 * @param {{neumaId: string, name?: string, participantKind?: string}|null} member
 */
export const showSheetOf = (member) => {
  const next = member?.neumaId ? Object.freeze({ neumaId: member.neumaId, name: member.name || member.neumaId, participantKind: member.participantKind || null }) : null;
  if ((subject?.neumaId || null) === (next?.neumaId || null)) return;
  subject = next;
  for (const fn of listeners) fn();
};

const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const read = () => subject;

/** The member named for the RECORD window, or null. */
export const useSheetSubject = () => useSyncExternalStore(subscribe, read, read);

/**
 * pure — whose record to show, and whether that is someone other than the being in the stream.
 * @param {{neumaId: string}|null} named   the member a door named
 * @param {{neumaId?: string}|null} linked the being linked into the stream
 * @returns {{shown: Object|null, apart: boolean}}
 */
export const sheetShown = (named, linked) => {
  const apart = Boolean(named?.neumaId) && named.neumaId !== (linked?.neumaId || null);
  return { shown: apart ? named : (linked || null), apart };
};
