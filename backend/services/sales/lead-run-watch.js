// THE WATCH ON A LEAD RUN — the chat that started a run is told, in that chat, the moment it ends.
// Design note, 2026-11-26, to a sales member that had said […]: […] It was not: a
// run's end told the operator and (the house clock allowing) woke the seat, but nothing came back to the chat that
// started it, so the promise could not be kept. sales/run now sets a watch (chat-watch.js) as it starts the run, and
// the run fires it here as it ends: that chat takes its next turn on what the run did. A run cut off by a restart
// fires as lost at the next start (server-boot.js), so no chat waits on a run that is gone.

import { armWatch, fireWatches } from '../chat-watch.js';
import { createLogger } from '../logger.js';

const log = createLogger('LeadRunWatch');
/** The kind of watch a chat holds on a lead run. */
export const RUN_WATCH = 'lead-run';

/**
 * impure — set the watch for the chat that started this run. Null when it is no chat that can be told (a wake).
 * @param {{wallet: string, laneId: string, sessionId: ?string, run: {id: string, segment: string}}} q
 */
export const watchRun = ({ wallet, laneId, sessionId, run }) => armWatch({ wallet, laneId, sessionId, kind: RUN_WATCH, ref: run.id, label: `The lead run for "${run.segment}"` })
  .catch((err) => { log.warn('the run\'s watch could not be set', { run: run.id, error: err.message }); return null; });

/** pure — what the chat is told when its run ends. */
export const runEndedWords = (run, counts) => `It ended: ${run.ended}. ${counts}. Read sales/run {status: true} for where every audience stands now, do each one's next step, and tell your operator what the run did.`;

/** impure — the run ended: every chat watching it is told. Never throws (a run's end is not held up by a watch). */
export const tellRunWatch = (run, counts) => fireWatches(RUN_WATCH, run.id, runEndedWords(run, counts))
  .catch((err) => { log.warn('the run\'s watch could not be fired', { run: run.id, error: err.message }); return 0; });

/** What a chat is told of a run that did not survive a restart. */
export const RUN_LOST_WORDS = 'It was cut off when the app closed before it finished. What it had filed stands on the record; nothing more was done. Read sales/run {status: true} and start it again where work still waits.';
