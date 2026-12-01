/**
 * THE WORDS ON SCREEN — captions and headlines, set as type. Pure.
 *
 * Most short-video viewers watch muted, so every spoken line is also read: a
 * few words at a time, large, in the middle band of a 1080x1920 frame. A scene's
 * headline (the one term or number being taught) stands above it for the whole
 * scene. Both stay inside the area TikTok leaves clear: its buttons cover the
 * right edge and its own caption the bottom third (the same SAFE margin the
 * motion kit stage keeps).
 *
 * Written as an ASS script, which ffmpeg burns into the picture (libass): the
 * words are exactly the storyboard's words, never a model's drawing of them.
 */
import { LINE_LEAD_S } from './storyboard.js';

export const FRAME = Object.freeze({ width: 1080, height: 1920 });
/** Left and right margins that clear the platform's buttons; the type is centred between them. */
const MARGIN_L = 110;
const MARGIN_R = 170;
const CENTRE_X = Math.round((MARGIN_L + (FRAME.width - MARGIN_R)) / 2);
const CAPTION_Y = 1250;
const HEADLINE_TOP = 250;
const CHUNK_WORDS_MAX = 3;
const CHUNK_CHARS_MAX = 18;
/** A pause is heard after punctuation; its chunk is held that much longer. */
const PAUSE_WEIGHT = 4;

const endsPhrase = (word) => /[.,!?;:—]$/.test(word);
const shown = (word) => word.replace(/[.,;:—]+$/, '').toUpperCase();

/**
 * Split a spoken line into the chunks a viewer reads, timed across the line. Pure.
 * Without word timings from the voice, each chunk takes time in proportion to
 * its letters, plus a beat after punctuation — close enough over one short line.
 * @param {string} say the scene's line
 * @param {number} from seconds into the FILM where the line's first word starts
 * @param {number} spokenSeconds how long the line takes
 * @returns {Array<{start: number, end: number, text: string}>}
 */
export const captionChunks = (say, from, spokenSeconds) => {
  const groups = [];
  let group = [];
  const close = () => { if (group.length) { groups.push(group); group = []; } };
  for (const word of String(say).split(/\s+/).filter(Boolean)) {
    const length = [...group, word].map(shown).join(' ').length;
    if (group.length >= CHUNK_WORDS_MAX || (group.length && length > CHUNK_CHARS_MAX)) close();
    group.push(word);
    if (endsPhrase(word)) close();
  }
  close();
  const weights = groups.map((g) => g.map(shown).join(' ').length + (endsPhrase(g[g.length - 1]) ? PAUSE_WEIGHT : 0));
  const total = weights.reduce((a, b) => a + b, 0) || 1;
  let at = from;
  return groups.map((g, i) => {
    const start = at;
    at += (spokenSeconds * weights[i]) / total;
    return { start: Math.round(start * 100) / 100, end: Math.round(at * 100) / 100, text: g.map(shown).join(' ') };
  });
};

// pure — H:MM:SS.cc, the ASS clock
const assTime = (seconds) => {
  const cs = Math.max(0, Math.round(seconds * 100));
  const pad = (n) => String(n).padStart(2, '0');
  return `${Math.floor(cs / 360000)}:${pad(Math.floor(cs / 6000) % 60)}:${pad(Math.floor(cs / 100) % 60)}.${pad(cs % 100)}`;
};

// pure — a storyboard's words can never open an ASS override block or break a line
const assText = (text) => String(text).replace(/[{}\\]/g, '').replace(/\s+/g, ' ').trim();

const HEADER = `[Script Info]
ScriptType: v4.00+
PlayResX: ${FRAME.width}
PlayResY: ${FRAME.height}
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Caption,Inter,82,&H00FFFFFF,&H00FFFFFF,&H00101010,&H96000000,-1,0,0,0,100,100,0,0,1,8,3,5,${MARGIN_L},${MARGIN_R},0,1
Style: Headline,Inter,108,&H004AB8F5,&H004AB8F5,&H00101010,&H96000000,-1,0,0,0,100,100,1,0,1,9,3,8,${MARGIN_L},${MARGIN_R},${HEADLINE_TOP},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text`;

/**
 * The film's whole ASS script. Pure.
 * @param {Array<{start: number, seconds: number, spokenSeconds: number, say: string, headline: string}>} scenes a planned film's scenes
 * @returns {string}
 */
export const assScript = (scenes) => {
  const lines = [];
  for (const scene of scenes) {
    if (scene.headline) {
      lines.push(`Dialogue: 1,${assTime(scene.start + 0.1)},${assTime(scene.start + scene.seconds - 0.05)},Headline,,0,0,0,,{\\fad(180,120)}${assText(scene.headline).toUpperCase()}`);
    }
    for (const chunk of captionChunks(scene.say, scene.start + LINE_LEAD_S, scene.spokenSeconds)) {
      lines.push(`Dialogue: 0,${assTime(chunk.start)},${assTime(chunk.end)},Caption,,0,0,0,,{\\pos(${CENTRE_X},${CAPTION_Y})}${assText(chunk.text)}`);
    }
  }
  return `${HEADER}\n${lines.join('\n')}\n`;
};
