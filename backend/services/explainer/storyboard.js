/**
 * THE STORYBOARD — what a being writes to get a finished explainer video, and
 * the law it is read by. Pure.
 *
 * A being writes only what a person would: a title, and per scene the line that
 * is SAID, the picture that is SHOWN, and optionally a few big words on screen.
 * Everything a video model is bad at is kept out of its hands here: the picture
 * prompts are told to draw no words (a diffusion model cannot spell, and what it
 * spells smears once it moves), so every word a viewer reads is set as type over
 * the footage by captions.js. Lengths are bounded by what the clip model renders
 * (2 to 10 seconds a clip), so a line that cannot fit is refused with the fix
 * before any card, never cut off in the film.
 */

export const SCENES_MIN = 3;
export const SCENES_MAX = 10;
const SAY_WORDS_MIN = 3;
export const SAY_WORDS_MAX = 24;
const SHOW_CHARS_MIN = 12;
const SHOW_CHARS_MAX = 400;
export const HEADLINE_WORDS_MAX = 5;
const HEADLINE_CHARS_MAX = 32;
const TITLE_CHARS_MAX = 90;
const LOOK_CHARS_MAX = 240;

/** The clip model's own bounds (pipelines-video.js, video.ltx.i2v). */
const CLIP_SECONDS_MIN = 3;
const CLIP_SECONDS_MAX = 10;
/** Silence left after a line before the cut, and before its first word. */
export const LINE_LEAD_S = 0.15;
const LINE_TAIL_S = 0.45;
/** A comfortable read-aloud pace, used only when no voice gives the real length. */
const WORDS_PER_SECOND = 2.6;

/**
 * THE PROMPTS, written the way each model's publisher says it was trained
 * (docs/research/explainer-video-prompting.md):
 * - the still model reads PROSE with the medium named first, the light described
 *   (where it comes from), and a closing `Style: … Mood: …` line repeated word for
 *   word across a series so the pictures match. It has no negative prompt and
 *   handles "no X" badly (naming a thing draws it), so the picture is kept free of
 *   words by saying what IS there: clean, unmarked surfaces;
 * - the clip model reads the art style as its first phrase (an illustrated look
 *   otherwise drifts toward photographs), then what HAPPENS in verbs, the camera
 *   move, and specific sounds. The engine's writer expands that line, looking at
 *   the still, into the long caption the model was trained on.
 */
/** The house look every scene shares, so a film reads as one piece: the medium, and the style line. */
export const HOUSE_LOOK = 'a bold graphic-novel illustration drawn with heavy black ink contours and flat colour fills, lit in electric cyan and warm amber against a deep blue-black night';
const HOUSE_STYLE = 'inked graphic novel, limited three-colour palette, strong silhouettes';
const LIGHT = 'A warm amber light falls from one side and a cool cyan glow rims the subject from behind.';
// Depth gives the clip something to move through. (A […] was drawn as a literal lump.)
const DEPTH = 'Behind the subject, plain shapes fade into haze in the far distance.';
// Said as a place, never as a frame: "vertical frame", "paper" and "dark bands" each drew a border or a letterbox (2026-11-21).
const SPACE = 'The scene fills the whole picture from edge to edge. Open dark sky stands above the subject and plain dark ground lies below it, and every surface is clean and blank.';
const CLIP_STYLE = 'Style: 2D illustrated animation with ink outlines and flat colour, the drawing style unchanged throughout.';
const MOVES = 'The subject drifts and turns slowly while its light pulses, and small details behind it shift';
// One camera move per scene, in turn, so a film is not the same push-in five times.
const CAMERA = Object.freeze([
  'The camera pushes in slowly toward the subject and settles with it filling more of the frame.',
  'The camera tracks slowly to the right, and the subject ends centred.',
  'The camera circles a little way around the subject, and its far side comes into view.',
  'The camera tilts upward slowly from the ground until the whole subject is in frame.',
  'The camera pulls back slowly, and more of the place around the subject comes into view.',
]);
const SOUND = 'Soft, specific sounds follow each movement over quiet night air. No speech, no music.';

const MOVES_CHARS_MAX = 240;
const SCENE_KEYS = Object.freeze(['say', 'show', 'moves', 'headline']);
const FILM_KEYS = Object.freeze(['type', 'title', 'scenes', 'look']);

const clean = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
const wordsOf = (text) => clean(text).split(' ').filter(Boolean);
const refuse = (reason) => ({ ok: false, reason });

// pure — one scene read against the law; `n` is the number a person counts (from 1).
const readScene = (scene, n) => {
  if (!scene || typeof scene !== 'object' || Array.isArray(scene)) return refuse(`scene ${n} must be an object {say, show, moves?, headline?}`);
  const extra = Object.keys(scene).filter((k) => !SCENE_KEYS.includes(k));
  if (extra.length) return refuse(`scene ${n} carries ${extra.join(', ')} — a scene takes only say, show, moves and headline; its length follows the line that is said`);
  const say = clean(scene.say);
  const said = wordsOf(say).length;
  if (said < SAY_WORDS_MIN) return refuse(`scene ${n} needs {say}: the words spoken over it, ${SAY_WORDS_MIN} to ${SAY_WORDS_MAX} words`);
  if (said > SAY_WORDS_MAX) return refuse(`scene ${n} says ${said} words; one scene holds ${SAY_WORDS_MAX} at most (about ten seconds) — split it into two scenes, each with its own picture`);
  const show = clean(scene.show);
  if (show.length < SHOW_CHARS_MIN) return refuse(`scene ${n} needs {show}: the picture, described as a thing you could photograph or draw (a subject, where it is, what it is doing) — never words or a diagram label`);
  if (show.length > SHOW_CHARS_MAX) return refuse(`scene ${n}'s show is ${show.length} characters; keep it under ${SHOW_CHARS_MAX} — one subject, one action`);
  const moves = clean(scene.moves);
  if (moves.length > MOVES_CHARS_MAX) return refuse(`scene ${n}'s moves is ${moves.length} characters; keep it under ${MOVES_CHARS_MAX} — one or two things that happen, each with a verb`);
  const headline = clean(scene.headline);
  if (headline.length > HEADLINE_CHARS_MAX || wordsOf(headline).length > HEADLINE_WORDS_MAX) {
    return refuse(`scene ${n}'s headline is too long; it is the ONE term or number being taught, at most ${HEADLINE_WORDS_MAX} words and ${HEADLINE_CHARS_MAX} characters — the full sentence belongs in say`);
  }
  return { ok: true, value: Object.freeze({ say, show, moves, headline }) };
};

/**
 * Read a filed storyboard. Pure.
 * @param {object} payload the filed fields {title, scenes, look?}
 * @returns {{ok: true, value: {title: string, look: string, scenes: Array<{say: string, show: string, moves: string, headline: string}>}} | {ok: false, reason: string}}
 */
export const readStoryboard = (payload) => {
  if (!payload || typeof payload !== 'object') return refuse('video/explainer needs {title, scenes}');
  const extra = Object.keys(payload).filter((k) => !FILM_KEYS.includes(k));
  if (extra.length) return refuse(`video/explainer takes only title, scenes and look (got: ${extra.join(', ')})`);
  const title = clean(payload.title);
  if (!title) return refuse('video/explainer needs {title}: what the video teaches, in a few words');
  if (title.length > TITLE_CHARS_MAX) return refuse(`title is ${title.length} characters; keep it under ${TITLE_CHARS_MAX}`);
  if (!Array.isArray(payload.scenes)) return refuse('video/explainer needs {scenes}: a list of {say, show, moves?, headline?}');
  if (payload.scenes.length < SCENES_MIN || payload.scenes.length > SCENES_MAX) {
    return refuse(`a film is ${SCENES_MIN} to ${SCENES_MAX} scenes (got ${payload.scenes.length}); five to eight is a good short video`);
  }
  const look = clean(payload.look);
  if (look.length > LOOK_CHARS_MAX) return refuse(`look is ${look.length} characters; keep it under ${LOOK_CHARS_MAX} — a drawing style and a palette`);
  const scenes = [];
  for (const [i, scene] of payload.scenes.entries()) {
    const read = readScene(scene, i + 1);
    if (!read.ok) return read;
    scenes.push(read.value);
  }
  return { ok: true, value: Object.freeze({ title, look, scenes: Object.freeze(scenes) }) };
};

const sentence = (text) => { const t = text.replace(/[.\s]+$/, ''); return `${t.charAt(0).toUpperCase()}${t.slice(1)}.`; };

/**
 * The still's prompt: medium first, the scene in prose, its light and depth, the
 * room left for the words, and the style line every scene of the film repeats. Pure.
 * A film's own `look` replaces the medium and the style line (and the house light with them).
 */
const stillPrompt = (scene, look) => [
  sentence(look ? `An illustration: ${look}` : HOUSE_LOOK),
  sentence(scene.show),
  ...(look ? [] : [LIGHT]),
  DEPTH, SPACE,
  `Style: ${look || HOUSE_STYLE}. Mood: quiet, precise, expectant.`,
].join(' ');

/** The clip's line: the style first, what happens, the camera's move, the sound. Pure. */
const motionPrompt = (scene, index) => [
  CLIP_STYLE, sentence(scene.show), sentence(scene.moves || MOVES), CAMERA[index % CAMERA.length], SOUND,
].join(' ');

/** How long a line takes to read aloud when no voice has spoken it yet. Pure. */
const estimateSpokenSeconds = (say) => Math.max(1.5, wordsOf(say).length / WORDS_PER_SECOND);

/**
 * One scene's timing from the length of its spoken line. Pure. The clip is asked
 * for whole seconds inside the model's bounds; a line that outlasts the longest
 * clip stretches the scene (the cut slows that clip a little) and is never cut.
 * @param {number} spokenSeconds
 * @returns {{clipSeconds: number, seconds: number}}
 */
export const sceneTiming = (spokenSeconds) => {
  const needed = LINE_LEAD_S + spokenSeconds + LINE_TAIL_S;
  const clipSeconds = Math.min(CLIP_SECONDS_MAX, Math.max(CLIP_SECONDS_MIN, Math.ceil(needed)));
  return { clipSeconds, seconds: Math.round(Math.max(clipSeconds, needed) * 100) / 100 };
};

/**
 * The whole film's plan: every scene with its prompts, its length and where it starts. Pure.
 * @param {{look: string, scenes: Array<object>}} board a read storyboard
 * @param {Array<number|null>} spoken seconds each line takes when spoken; null = estimate it
 * @returns {{seconds: number, scenes: Array<object>}}
 */
export const planFilm = (board, spoken = []) => {
  let at = 0;
  const scenes = board.scenes.map((scene, i) => {
    const spokenSeconds = Number.isFinite(spoken[i]) ? spoken[i] : estimateSpokenSeconds(scene.say);
    const timing = sceneTiming(spokenSeconds);
    const planned = Object.freeze({
      ...scene, index: i, start: Math.round(at * 100) / 100, spokenSeconds, ...timing,
      stillPrompt: stillPrompt(scene, board.look), motionPrompt: motionPrompt(scene, i),
    });
    at += timing.seconds;
    return planned;
  });
  return Object.freeze({ seconds: Math.round(at * 100) / 100, scenes: Object.freeze(scenes) });
};
