/**
 * THE STORYBOARD'S LAW, THE WORDS ON SCREEN AND THE CUT'S ARGUMENTS — pure
 * functions called with real inputs (RULE 0: nothing stands in for anything).
 */
import { describe, test, expect } from 'vitest';
import { readStoryboard, planFilm, sceneTiming } from '../../backend/services/explainer/storyboard.js';
import { captionChunks, assScript } from '../../backend/services/explainer/captions.js';
import { filmArgs, encodersIn } from '../../backend/services/explainer/assemble.js';

const scene = (over = {}) => ({ say: 'A blockchain is a list of pages, each locked to the last.', show: 'a chain of glowing glass blocks linking across a night sky', ...over });
const film = (over = {}) => ({ title: 'What is a blockchain?', scenes: [scene({ headline: 'Block = a page' }), scene(), scene()], ...over });

describe('readStoryboard', () => {
  test('a plain storyboard is read, with the house look when none is given', () => {
    const read = readStoryboard({ type: 'video/explainer', ...film() });
    expect(read.ok).toBe(true);
    expect(read.value.look).toBe('');
    expect(read.value.scenes[0]).toEqual({ say: scene().say, show: scene().show, moves: '', headline: 'Block = a page' });
    expect(readStoryboard(film({ look: 'flat paper cut-outs, warm colours' })).value.look).toBe('flat paper cut-outs, warm colours');
  });

  test('every refusal names the scene and the way to fix it', () => {
    const reason = (payload) => readStoryboard(payload).reason;
    expect(reason(film({ scenes: [scene(), scene()] }))).toMatch(/3 to 10 scenes \(got 2\)/);
    expect(reason(film({ title: '' }))).toMatch(/needs \{title\}/);
    expect(reason(film({ scenes: [scene(), scene({ say: Array(30).fill('word').join(' ') }), scene()] }))).toMatch(/scene 2 says 30 words.*split it into two scenes/);
    expect(reason(film({ scenes: [scene(), scene(), scene({ show: 'a chart' })] }))).toMatch(/scene 3 needs \{show\}/);
    expect(reason(film({ scenes: [scene({ headline: 'this headline is far too long to be one term' }), scene(), scene()] }))).toMatch(/scene 1's headline is too long/);
    expect(reason(film({ scenes: [scene({ seconds: 5 }), scene(), scene()] }))).toMatch(/scene 1 carries seconds — a scene takes only say, show, moves and headline/);
    expect(reason(film({ music: 'x' }))).toMatch(/takes only title, scenes and look \(got: music\)/);
  });
});

describe('planFilm', () => {
  test('a clip is whole seconds inside the model\'s bounds and scenes follow one another', () => {
    expect(sceneTiming(1)).toEqual({ clipSeconds: 3, seconds: 3 });
    expect(sceneTiming(4.2)).toEqual({ clipSeconds: 5, seconds: 5 });
    // A line that outlasts the longest clip stretches the scene; it is never cut.
    expect(sceneTiming(10.4)).toEqual({ clipSeconds: 10, seconds: 11 });
    const plan = planFilm(readStoryboard(film()).value, [2.6, 3.6, 4.6]);
    expect(plan.scenes.map((s) => [s.start, s.clipSeconds, s.seconds])).toEqual([[0, 4, 4], [4, 5, 5], [9, 6, 6]]);
    expect(plan.seconds).toBe(15);
  });

  test('the still is prose with the medium first and the style line last, and never names what it must not draw', () => {
    const [first] = planFilm(readStoryboard(film()).value).scenes;
    expect(first.stillPrompt).toMatch(/^A bold graphic-novel illustration [^.]+\. A chain of glowing glass blocks linking across a night sky\. /);
    expect(first.stillPrompt).toMatch(/every surface is clean and blank\. Style: inked graphic novel[^.]+\. Mood: [^.]+\.$/);
    expect(first.stillPrompt).not.toMatch(/\bno (text|letters|numbers|logos)\b/i);
  });

  test('a film\'s own look replaces the medium and the style line, word for word in every scene', () => {
    const plan = planFilm(readStoryboard(film({ look: 'flat paper cut-outs, warm colours' })).value);
    for (const s of plan.scenes) {
      expect(s.stillPrompt).toMatch(/^An illustration: flat paper cut-outs, warm colours\. /);
      expect(s.stillPrompt).toMatch(/Style: flat paper cut-outs, warm colours\. Mood/);
      expect(s.stillPrompt).not.toMatch(/amber/);
    }
  });

  test('the clip line opens with the art style, says what happens, and each scene gets its own camera move', () => {
    const plan = planFilm(readStoryboard(film({ scenes: [scene({ moves: 'the blocks light up one after another' }), scene(), scene()] })).value);
    const [a, b, c] = plan.scenes.map((s) => s.motionPrompt);
    expect(a).toMatch(/^Style: 2D illustrated animation[^.]+\. A chain of glowing glass blocks linking across a night sky\. The blocks light up one after another\. The camera pushes in slowly/);
    expect(b).toMatch(/The subject drifts and turns slowly[^.]+\. The camera tracks slowly to the right/);
    expect(c).toMatch(/The camera circles a little way around/);
    expect(a).toMatch(/No speech, no music\.$/);
  });
});

describe('the words on screen', () => {
  test('a line is read a few words at a time, across exactly the time it is spoken', () => {
    const chunks = captionChunks('Change one page, and every lock after it breaks.', 10, 4);
    expect(chunks.map((c) => c.text)).toEqual(['CHANGE ONE PAGE', 'AND EVERY LOCK', 'AFTER IT BREAKS']);
    expect(chunks[0].start).toBe(10);
    expect(chunks.at(-1).end).toBe(14);
    for (const [i, c] of chunks.entries()) if (i) expect(c.start).toBe(chunks[i - 1].end);
  });

  test('the script carries each headline for its scene and can never be broken by a storyboard\'s words', () => {
    const plan = planFilm(readStoryboard(film({ scenes: [scene({ headline: '{\\an1}21,000,000' }), scene(), scene()] })).value, [3, 3, 3]);
    const script = assScript(plan.scenes);
    expect(script).toMatch(/PlayResX: 1080\nPlayResY: 1920/);
    expect(script).toMatch(/Dialogue: 1,0:00:00\.10,0:00:03\.95,Headline,,0,0,0,,\{\\fad\(180,120\)\}AN121,000,000\n/);
    expect(script.match(/,Headline,/g)).toHaveLength(1);
    expect(script).toMatch(/Dialogue: 0,0:00:00\.15,[^\n]+,Caption,,0,0,0,,\{\\pos\(510,1250\)\}A BLOCKCHAIN IS\n/);
  });
});

describe('the cut\'s arguments', () => {
  const scenes = [
    { clip: '/w/a.mp4', clipSeconds: 4, seconds: 4, start: 0, narration: { file: '/w/0.pcm', format: 'pcm_f32le', sampleRate: 24000 } },
    { clip: '/w/b.mp4', clipSeconds: 10, seconds: 11, start: 4, narration: { file: '/w/1.pcm', format: 'pcm_f32le', sampleRate: 24000 } },
  ];
  const args = (sound, list = scenes) => filmArgs({ scenes: list, sound, encoderArgs: ['-c:v', 'libopenh264'], title: 'T', out: '/w/film.mp4' });
  const graph = (a) => a[a.indexOf('-filter_complex') + 1];

  test('each line starts on its scene; a scene longer than its clip slows the clip', () => {
    const a = args('voice');
    expect(a.slice(a.indexOf('-i'), a.indexOf('-filter_complex'))).toEqual(['-i', '/w/a.mp4', '-i', '/w/b.mp4', '-f', 'f32le', '-ar', '24000', '-ac', '1', '-i', '/w/0.pcm', '-f', 'f32le', '-ar', '24000', '-ac', '1', '-i', '/w/1.pcm']);
    expect(graph(a)).toContain('[0:v]fps=24,scale=1080:1920');
    expect(graph(a)).toContain('[1:v]setpts=1.1*PTS,fps=24');
    expect(graph(a)).toContain('[2:a]aresample=48000,adelay=150:all=1[a0]');
    expect(graph(a)).toContain('[3:a]aresample=48000,adelay=4150:all=1[a1]');
    expect(graph(a)).toContain('concat=n=2:v=1:a=0,ass=captions.ass[vout]');
    expect(a.slice(-3)).toEqual(['-t', '15', '/w/film.mp4']);
  });

  test('with no voice the clips\' own sound is kept, or the film is silent', () => {
    const quiet = scenes.map((s) => ({ ...s, narration: null }));
    expect(graph(args('clips', quiet))).toContain('[1:a]atempo=0.909,aresample=48000');
    expect(graph(args('silent', quiet))).toContain('anullsrc=r=48000:cl=stereo,atrim=duration=15[aout]');
  });

  test('the encoders are read from what this ffmpeg has, best first', () => {
    const listing = ' V....D libopenh264          OpenH264\n V....D h264_nvenc            NVIDIA\n A....D aac   AAC\n';
    expect(encodersIn(listing).map((e) => e.name)).toEqual(['h264_nvenc', 'libopenh264']);
    expect(encodersIn(' A....D aac   AAC\n')).toEqual([]);
  });
});
