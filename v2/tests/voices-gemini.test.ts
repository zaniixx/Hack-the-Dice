import { afterEach, describe, expect, it } from 'vitest';
import { VOICE_FX } from '../src/audio/voice';
import { BOSS_VOICES, clipKey } from '../src/content/boss-voices';
import { CORP_VOICES } from '../src/content/corp-voices';
import { fakeMp3 } from '../tools/mp3';
import {
  INTERACTIONS_API,
  VOICES_API,
  extractAudioBase64,
  loadAllJobs,
  parseArgs,
  run,
  stageLine,
  styleFor,
  type Cast,
  type Env,
} from '../tools/voices-gemini';

interface NodeFs {
  existsSync(path: string): boolean;
  mkdirSync(path: string, opts?: { recursive?: boolean }): void;
  mkdtempSync(prefix: string): string;
  readFileSync(path: string): Uint8Array;
  readFileSync(path: string, encoding: 'utf8'): string;
  readdirSync(path: string): string[];
  rmSync(path: string, opts?: { recursive?: boolean; force?: boolean }): void;
  writeFileSync(path: string, data: string | Uint8Array): void;
}
interface NodePath {
  join(...paths: string[]): string;
  resolve(...paths: string[]): string;
}
interface NodeOs {
  tmpdir(): string;
}
interface NodeUrl {
  fileURLToPath(url: string): string;
}
interface NodeProcess {
  exitCode?: number;
}

const loadBuiltin = <T>(s: string): Promise<T> => import(/* @vite-ignore */ s) as Promise<T>;
const [fs, path, os, url] = await Promise.all([
  loadBuiltin<NodeFs>('node:fs'),
  loadBuiltin<NodePath>('node:path'),
  loadBuiltin<NodeOs>('node:os'),
  loadBuiltin<NodeUrl>('node:url'),
]);
const proc = (globalThis as unknown as { process: NodeProcess }).process;

const ROOT = path.resolve(path.join(url.fileURLToPath(import.meta.url), '..', '..'));
const REAL_CONTENT_DIR = path.join(ROOT, 'src', 'content');
const REAL_CAST_PATH = path.join(ROOT, 'tools', 'gemini-cast.json');

const PREBUILT_VOICES = new Set([
  'Zephyr', 'Puck', 'Charon', 'Kore', 'Fenrir', 'Leda', 'Orus', 'Aoede', 'Callirrhoe',
  'Autonoe', 'Enceladus', 'Iapetus', 'Umbriel', 'Algieba', 'Despina', 'Erinome',
  'Algenib', 'Rasalgethi', 'Laomedeia', 'Achernar', 'Alnilam', 'Schedar', 'Gacrux',
  'Pulcherrima', 'Achird', 'Zubenelgenubi', 'Vindemiatrix', 'Sadachbia', 'Sadaltager',
  'Sulafat',
]);

const REQUIRED_BOSS_BEATS = [
  'intro', 'rematch', 'grudge', 'rule', 'ruleUnpaid', 'weak', 'big', 'half', 'critical',
  'lastExecute', 'rerollSpam', 'idle', 'restored', 'defeat', 'victory', 'story', 'resume',
  'reply', 'intercept', 'lockHigh', 'lockLow', 'executeNoReroll', 'rerollMany',
  'abilityUsed', 'badArtifactOrder', 'bigPreview', 'tinyPreview', 'specialDie',
];
const REQUIRED_GHOST_BEATS = [
  'welcome', 'skip', 'breach', 'bossDown', 'traced', 'market', 'marketIdle',
  'lastExecute', 'briefing', 'debrief', 'tutorial',
];
const REQUIRED_CORP_BEATS = ['greet', 'weak', 'hurt', 'breach', 'owned', 'traced'];

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'htd-voices-gemini-'));
  tempDirs.push(dir);
  return dir;
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function fakeInteractionsResponse(wavPayload: Uint8Array): Response {
  return new Response(
    JSON.stringify({
      steps: [
        { type: 'user_input', content: [{ type: 'text', text: 'ignored' }] },
        {
          type: 'model_output',
          content: [
            { type: 'audio', mime_type: 'audio/wav', data: bytesToBase64(wavPayload) },
          ],
        },
      ],
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}

function writeMiniContent(contentDir: string, extraContracts = false): void {
  fs.mkdirSync(contentDir, { recursive: true });
  fs.writeFileSync(
    path.join(contentDir, 'boss-voices.ts'),
    `export function clipKey(bossId: string, text: string): string {
  let h = 2166136261;
  const s = \`\${bossId}|\${text}\`;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36).padStart(7, '0');
}
export const BOSS_VOICES = {
  antivirus: {
    id: 'antivirus',
    rule: { quip: 'That die tested positive for being yours.' },
    lines: {
      intro: ['Oh. OH. Do NOT touch anything.'],
      rule: ['Threat neutralised! Upgrade to PREMIUM to see which one I took.'],
      lockHigh: ['You locked the {high}. Suspicious.'],
      bigPreview: ['{total}? Panic!'],
    },
    stories: [{ title: 'Y2K', lines: ['Midnight came. Nothing happened.'] }],
    replies: { intro: [{ cmd: 'whoami', answer: 'You are a THREAT, is who you are.' }] },
  },
  watchdog: {
    id: 'watchdog',
    rule: { quip: 'crunchy!!!' },
    lines: {
      intro: ['hi!! hi!!! are you my friend??'],
      rule: ['nom. NOM. *growls with mouth full*'],
      idle: ['...'],
    },
    stories: [],
    replies: {},
  },
};
`,
  );

  fs.writeFileSync(
    path.join(contentDir, 'ghost.ts'),
    `export const GHOST = {
  id: 'ghost',
  lines: {
    welcome: ['Comms up. GHOST here.'],
    'throw.nudge': ['ROLL. Bottom right.'],
    'boss.antivirus': ['SCRUBB. Older than you.'],
  },
};
`,
  );

  fs.writeFileSync(
    path.join(contentDir, 'corp-voices.ts'),
    `export const CORP_VOICES = {
  omnidyne: {
    id: 'omnidyne',
    lines: {
      greet: ['Welcome to OMNIDYNE.'],
      hurt: ['Escalating. Someone senior has been paged.'],
    },
  },
};
`,
  );

  if (extraContracts) {
    fs.writeFileSync(
      path.join(contentDir, 'contracts.ts'),
      `export const CONTRACTS = [
  {
    id: 'c1',
    speaker: 'ghost',
    boss: 'antivirus',
    briefing: ['Contract live. Hit the node cleanly.'],
    debrief: ['Clean pull. Payout cleared.'],
    intercept: ['Unauthorized contractor detected.'],
  },
];
`,
    );
  }
}

function writeMiniCast(castPath: string): Cast {
  const cast: Cast = {
    defaults: { model: 'gemini-3.8-flash-tts' },
    speakers: {
      antivirus: {
        name: 'DR. SCRUBB, PhD',
        voice_id: '',
        prebuilt_voice: 'Puck',
        voice_design: {
          display_name: 'DR. SCRUBB, PhD',
          gender: 'male',
          language_code: 'en-US',
          prompt: 'Nasal neurotic male antivirus voice.',
        },
        default_style: 'fussy clinical disgust',
        beat_styles: {
          intro: 'revolted clinical disgust, clipped rapid pace',
          rule: 'smug clinical triumph',
          story: 'indignant nostalgic rant',
          reply: 'snappy outraged retort',
          intercept: 'officious clinical warning',
        },
      },
      watchdog: {
        name: 'GOOD BOY',
        voice_id: '',
        prebuilt_voice: 'Fenrir',
        voice_design: {
          display_name: 'GOOD BOY',
          gender: 'male',
          language_code: 'en-US',
          prompt: 'Manic feral guard-dog AI voice.',
        },
        default_style: 'giddy puppy snapping to snarl',
        beat_styles: {
          intro: 'ecstatic puppy joy snapping into feral snarl',
          rule: 'manic chomping glee',
          idle: 'eerie hushed stalking whisper',
        },
      },
      ghost: {
        name: 'GHOST',
        voice_id: '',
        prebuilt_voice: 'Schedar',
        voice_design: {
          display_name: 'GHOST',
          gender: 'neutral',
          language_code: 'en-US',
          prompt: 'Cool dry fixer voice.',
        },
        default_style: 'dry calm competence',
        beat_styles: {
          welcome: 'dry calm warmth',
          tutorial: 'clear patient instruction',
          'tutorial.nudge': 'dry patient nudging',
          boss: 'seasoned tactical briefing',
          briefing: 'crisp tactical focus',
          debrief: 'reflective tired calm',
        },
      },
      omnidyne: {
        name: 'OMNIDYNE',
        voice_id: '',
        prebuilt_voice: 'Zephyr',
        voice_design: {
          display_name: 'OMNIDYNE',
          gender: 'female',
          language_code: 'en-US',
          prompt: 'Polished bright corporate HR announcer.',
        },
        default_style: 'polished cheerful corporate HR voice',
        beat_styles: {
          greet: 'bright welcoming corporate IVR cheer',
          hurt: 'tightly composed corporate alarm',
        },
      },
    },
  };
  fs.writeFileSync(castPath, JSON.stringify(cast, null, 2));
  return cast;
}

afterEach(() => {
  proc.exitCode = undefined;
  while (tempDirs.length) {
    const dir = tempDirs.pop()!;
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

describe('tools/gemini-cast.json and VOICE_FX coverage', () => {
  it('casts all 15 speakers with valid studio prebuilt voices, complete beat styles, and VOICE_FX presets', () => {
    const cast = JSON.parse(fs.readFileSync(REAL_CAST_PATH, 'utf8')) as Cast;
    const bossIds = Object.keys(BOSS_VOICES);
    const corpIds = Object.keys(CORP_VOICES);
    const allIds = [...bossIds, 'ghost', ...corpIds];

    expect(allIds).toHaveLength(15);
    expect(Object.keys(cast.speakers).sort()).toEqual([...allIds].sort());

    const usedPrebuilt = new Set<string>();
    for (const id of allIds) {
      const sp = cast.speakers[id];
      expect(sp, id).toBeDefined();
      expect(sp.name.length, id).toBeGreaterThan(0);
      expect(PREBUILT_VOICES.has(sp.prebuilt_voice), `${id}: ${sp.prebuilt_voice}`).toBe(true);
      usedPrebuilt.add(sp.prebuilt_voice);
      expect(['male', 'female', 'neutral']).toContain(sp.voice_design.gender);
      expect(['en-US', 'en-GB']).toContain(sp.voice_design.language_code);
      expect(sp.voice_design.prompt.length, id).toBeGreaterThan(30);
      expect(sp.default_style.length, id).toBeGreaterThan(5);
      // Every cast speaker has a matching Web Audio playback FX preset.
      expect(VOICE_FX[id], `VOICE_FX.${id}`).toBeDefined();
    }
    expect(usedPrebuilt.size).toBe(15);

    for (const id of bossIds) {
      const styles = cast.speakers[id].beat_styles ?? {};
      for (const beat of REQUIRED_BOSS_BEATS) {
        expect(styles[beat], `${id}.${beat}`).toBeTruthy();
      }
      // Emotional contrast: bosses have multiple distinct delivery styles across beats.
      expect(new Set(Object.values(styles)).size, id).toBeGreaterThan(10);
    }

    for (const beat of REQUIRED_GHOST_BEATS) {
      expect(cast.speakers.ghost.beat_styles?.[beat], `ghost.${beat}`).toBeTruthy();
    }

    for (const id of corpIds) {
      const styles = cast.speakers[id].beat_styles ?? {};
      for (const beat of REQUIRED_CORP_BEATS) {
        expect(styles[beat], `${id}.${beat}`).toBeTruthy();
      }
    }
  });
});

describe('parseArgs', () => {
  it('parses all supported flags and defaults', () => {
    expect(parseArgs([])).toEqual({
      dryRun: false,
      designVoices: false,
      usePrebuilt: false,
      sample: false,
      speakers: [],
      maxClips: Infinity,
      concurrency: 2,
      force: false,
      prune: true,
      model: 'gemini-3.8-flash-tts',
    });

    expect(
      parseArgs([
        '--dry-run',
        '--design-voices',
        '--use-prebuilt',
        '--sample',
        '--speaker', 'antivirus,ghost',
        '--speaker=omnidyne',
        '--max-clips', '12',
        '--concurrency=4',
        '--force',
        '--no-prune',
        '--model', 'gemini-3.8-flash-lite-tts',
      ]),
    ).toEqual({
      dryRun: true,
      designVoices: true,
      usePrebuilt: true,
      sample: true,
      speakers: ['antivirus', 'ghost', 'omnidyne'],
      maxClips: 12,
      concurrency: 4,
      force: true,
      prune: false,
      model: 'gemini-3.8-flash-lite-tts',
    });
  });

  it('rejects unknown flags and invalid model/numeric values', () => {
    expect(() => parseArgs(['--bogus'])).toThrow(/Unknown option/);
    expect(() => parseArgs(['--model', 'gemini-2.0-flash'])).toThrow(/Invalid --model/);
    expect(() => parseArgs(['--concurrency', '0'])).toThrow(/positive integer/);
    expect(() => parseArgs(['--max-clips', '-1'])).toThrow(/non-negative integer/);
  });
});

describe('loadAllJobs, stageLine, and styleFor', () => {
  it('loads all real content banks, filters {placeholders}, and preserves beat metadata and clean clipKeys', async () => {
    const { speakers, jobs, failed } = await loadAllJobs(REAL_CONTENT_DIR);
    expect(failed).toEqual([]);
    expect(speakers.map(s => s.id).sort()).toEqual(
      [...Object.keys(BOSS_VOICES), 'ghost', ...Object.keys(CORP_VOICES)].sort(),
    );
    expect(jobs.length).toBeGreaterThan(500);

    // Zero templated lines slip through.
    for (const j of jobs) {
      expect(j.text).not.toMatch(/\{[^{}]+\}/);
      // Hash is ALWAYS computed on clean original text (never staged tags).
      expect(j.key).toBe(clipKey(j.speaker, j.text));
      expect(j.file).toBe(`${j.speaker}/${j.key}.mp3`);
    }

    // Includes boss stories, replies, and rule quips with proper beats.
    expect(jobs.some(j => j.speaker === 'antivirus' && j.beat === 'story')).toBe(true);
    expect(jobs.some(j => j.speaker === 'antivirus' && j.beat === 'reply')).toBe(true);
    expect(jobs.some(j => j.speaker === 'watchdog' && j.text === 'crunchy!!!' && j.beat === 'rule')).toBe(true);
    expect(jobs.some(j => j.speaker === 'omnidyne' && j.beat === 'greet')).toBe(true);
  });

  it('loads optional contracts.ts when present and skips gracefully when absent', async () => {
    const dirWithout = makeTempDir();
    writeMiniContent(dirWithout, false);
    const resA = await loadAllJobs(dirWithout);
    expect(resA.failed).toEqual([]);
    expect(resA.jobs.some(j => j.beat === 'briefing')).toBe(false);

    const dirWith = makeTempDir();
    writeMiniContent(dirWith, true);
    const resB = await loadAllJobs(dirWith);
    expect(resB.failed).toEqual([]);
    expect(resB.jobs.some(j => j.speaker === 'ghost' && j.beat === 'briefing')).toBe(true);
    expect(resB.jobs.some(j => j.speaker === 'ghost' && j.beat === 'debrief')).toBe(true);
    expect(resB.jobs.some(j => j.speaker === 'antivirus' && j.beat === 'intercept')).toBe(true);
  });

  it('stages inline Gemini 3.8 vocal tags tastefully while preserving raw clipKey stability', () => {
    const rawUpsell = 'Threat neutralised! Upgrade to PREMIUM to see which one I took.';
    const stagedUpsell = stageLine('antivirus', 'rule', rawUpsell);
    expect(stagedUpsell).toContain('<throat-clearing>');
    expect(stagedUpsell).toContain('<short pause>');
    expect(stagedUpsell).toContain('Upgrade to PREMIUM');
    expect(clipKey('antivirus', rawUpsell)).not.toBe(clipKey('antivirus', stagedUpsell));

    // Markdown stage directions become real Gemini vocal tags (never spoken literally).
    const stagedGrowl = stageLine('watchdog', 'rule', 'nom. NOM. *growls with mouth full*');
    expect(stagedGrowl).toContain('<growl>');
    expect(stagedGrowl).not.toContain('*');
    expect(stagedGrowl).not.toContain('mouth full');

    // Pure ellipsis turns into eerie vocalized pause.
    const stagedEllipsis = stageLine('watchdog', 'idle', '...');
    expect(stagedEllipsis).toContain('<pant>');
    expect(stagedEllipsis).toContain('<growl>');

    // Mid-line ellipsis adds a pause tag.
    const stagedPause = stageLine('antivirus', 'defeat', 'Tell my users... renew... their... subscrip');
    expect(stagedPause).toContain('<short pause>');

    // Deterministic output across repeated calls.
    expect(stageLine('wraith', 'intro', 'Ahh... another little light, come to flicker at the dark.')).toBe(
      stageLine('wraith', 'intro', 'Ahh... another little light, come to flicker at the dark.'),
    );
  });

  it('resolves beat styles, compound ghost keys, and antivirus PREMIUM upsell overrides', () => {
    const cast = JSON.parse(fs.readFileSync(REAL_CAST_PATH, 'utf8')) as Cast;
    expect(styleFor(cast, 'antivirus', 'intro')).toContain('disgust');
    expect(styleFor(cast, 'antivirus', 'rule', 'Upgrade to PREMIUM now!')).toContain('salesman');
    expect(styleFor(cast, 'ghost', 'throw')).toBe(cast.speakers.ghost.beat_styles?.tutorial);
    expect(styleFor(cast, 'ghost', 'throw.nudge')).toBe(cast.speakers.ghost.beat_styles?.['tutorial.nudge']);
    expect(styleFor(cast, 'ghost', 'boss.antivirus')).toBe(cast.speakers.ghost.beat_styles?.boss);
    expect(styleFor(cast, 'omnidyne', 'hurt')).toBe(cast.speakers.omnidyne.beat_styles?.hurt);
  });

  it('extracts audio base64 from the verified Gemini Interactions response shape', () => {
    const sample = bytesToBase64(new Uint8Array([1, 2, 3, 4]));
    expect(
      extractAudioBase64({
        steps: [
          { type: 'model_output', content: [{ type: 'text', text: 'skip' }] },
          { type: 'model_output', content: [{ type: 'audio', data: 'Zmlyc3Q=' }, { type: 'audio', data: sample }] },
        ],
      }),
    ).toBe(sample);
    expect(() => extractAudioBase64({ steps: [] })).toThrow(/no model_output audio/);
  });
});

describe('pipeline run (mocked fetch & transcode)', () => {
  it('designs voices via POST /v1beta/voices and persists voice_id atomically to cast JSON', async () => {
    const tmp = makeTempDir();
    const contentDir = path.join(tmp, 'content');
    const outDir = path.join(tmp, 'out');
    const castPath = path.join(tmp, 'gemini-cast.json');
    writeMiniContent(contentDir);
    writeMiniCast(castPath);

    const calls: { url: string; headers: Record<string, string>; body: Record<string, unknown> }[] = [];
    const logs: string[] = [];

    const env: Env = {
      apiKey: 'TEST_SECRET_KEY_DO_NOT_PRINT',
      contentDir,
      outDir,
      castPath,
      fetch: (async (input: string | URL | Request, init?: RequestInit) => {
        const urlStr = String(input);
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        calls.push({ url: urlStr, headers: (init?.headers ?? {}) as Record<string, string>, body });
        const voiceObj = body.voice as { display_name: string };
        return new Response(
          JSON.stringify({
            id: `voice_${voiceObj.display_name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
            sample_audio: { mime_type: 'audio/wav', data: bytesToBase64(new Uint8Array([82, 73, 70, 70])) },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }) as typeof fetch,
      transcode: async () => fakeMp3(1.5),
      log: s => logs.push(s),
      sleep: async () => {},
    };

    const res = await run(parseArgs(['--design-voices', '--speaker', 'antivirus,omnidyne']), env);
    expect(res.designed).toBe(2);
    expect(res.rendered).toBe(0);
    expect(calls).toHaveLength(2);
    expect(calls[0].url).toBe(VOICES_API);
    expect(calls[0].headers['x-goog-api-key']).toBe('TEST_SECRET_KEY_DO_NOT_PRINT');
    expect(calls[0].body).toEqual({
      store: true,
      voice: {
        model: 'gemini-3.8-flash-tts',
        type: 'prompted',
        display_name: 'DR. SCRUBB, PhD',
        gender: 'male',
        language_code: 'en-US',
        prompted: { input: 'Nasal neurotic male antivirus voice.' },
      },
    });

    const persisted = JSON.parse(fs.readFileSync(castPath, 'utf8')) as Cast;
    expect(persisted.speakers.antivirus.voice_id).toBe('voice_dr_scrubb_phd');
    expect(persisted.speakers.omnidyne.voice_id).toBe('voice_omnidyne');
    expect(persisted.speakers.watchdog.voice_id).toBe('');

    // Re-running without --force skips already designed voices.
    const res2 = await run(parseArgs(['--design-voices', '--speaker', 'antivirus,omnidyne']), env);
    expect(res2.designed).toBe(0);
    expect(calls).toHaveLength(2);

    // Key is never printed to logs.
    expect(logs.join('\n')).not.toContain('TEST_SECRET_KEY_DO_NOT_PRINT');
  });

  it('sends speech_metadata.style + staged text, preserves existing clips, and writes atomic sorted manifest', async () => {
    const tmp = makeTempDir();
    const contentDir = path.join(tmp, 'content');
    const outDir = path.join(tmp, 'out');
    const castPath = path.join(tmp, 'gemini-cast.json');
    writeMiniContent(contentDir);
    const cast = writeMiniCast(castPath);
    cast.speakers.antivirus.voice_id = 'voice_scrubb_custom';
    fs.writeFileSync(castPath, JSON.stringify(cast, null, 2));

    // Pre-seed one existing ElevenLabs-style clip on disk that must be preserved untouched.
    const existingLine = 'Oh. OH. Do NOT touch anything.';
    const existingKey = clipKey('antivirus', existingLine);
    const existingMp3 = fakeMp3(2.5);
    fs.mkdirSync(path.join(outDir, 'antivirus'), { recursive: true });
    fs.writeFileSync(path.join(outDir, 'antivirus', `${existingKey}.mp3`), existingMp3);

    const sentRequests: Record<string, unknown>[] = [];
    const transcodedInputs: Uint8Array[] = [];
    const wavMarker = new Uint8Array([82, 73, 70, 70, 42, 99]);

    const env: Env = {
      apiKey: 'KEY_OK',
      contentDir,
      outDir,
      castPath,
      fetch: (async (input: string | URL | Request, init?: RequestInit) => {
        expect(String(input)).toBe(INTERACTIONS_API);
        sentRequests.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
        return fakeInteractionsResponse(wavMarker);
      }) as typeof fetch,
      transcode: async wav => {
        transcodedInputs.push(wav);
        return fakeMp3(1.25);
      },
      log: () => {},
      sleep: async () => {},
    };

    const res = await run(parseArgs(['--speaker', 'antivirus', '--concurrency', '2']), env);
    // antivirus has 5 non-placeholder lines (intro, rule, story, reply, rule.quip); 1 preserved -> 4 rendered.
    expect(res.preserved).toBe(1);
    expect(res.rendered).toBe(4);
    expect(res.failed).toBe(0);
    expect(sentRequests).toHaveLength(4);
    expect(transcodedInputs).toHaveLength(4);
    expect([...transcodedInputs[0]]).toEqual([...wavMarker]);

    // Existing file on disk was NOT overwritten.
    const diskBytes = fs.readFileSync(path.join(outDir, 'antivirus', `${existingKey}.mp3`));
    expect(diskBytes.length).toBe(existingMp3.length);

    // Verify exact Interactions API payload contract & staging on the PREMIUM rule line.
    const rawRuleLine = 'Threat neutralised! Upgrade to PREMIUM to see which one I took.';
    const ruleReq = sentRequests.find(r => {
      const inp = r.input as [{ content: [{ text: string }] }];
      return inp[0].content[0].text.includes('Upgrade to PREMIUM');
    });
    expect(ruleReq).toBeDefined();
    expect(ruleReq?.model).toBe('gemini-3.8-flash-tts');
    expect(ruleReq?.store).toBe(false);
    expect(ruleReq?.response_format).toEqual({ type: 'audio' });
    expect(ruleReq?.generation_config).toEqual({ speech_config: [{ voice: 'voice_scrubb_custom' }] });
    const contentItem = (ruleReq?.input as [{ type: string; content: [{ type: string; text: string; annotations: [{ type: string; style: string }] }] }])[0].content[0];
    expect(contentItem.text).toContain('<throat-clearing>');
    expect(contentItem.annotations[0].type).toBe('speech_metadata');
    expect(contentItem.annotations[0].style).toContain('salesman');

    // Manifest is keyed by CLEAN original clipKey, sorted, with no leftover .tmp files.
    const manifest = JSON.parse(fs.readFileSync(path.join(outDir, 'manifest.json'), 'utf8')) as Record<
      string,
      Record<string, { file: string; duration: number }>
    >;
    const ruleKey = clipKey('antivirus', rawRuleLine);
    expect(manifest.antivirus[ruleKey]).toBeDefined();
    expect(manifest.antivirus[ruleKey].file).toBe(`antivirus/${ruleKey}.mp3`);
    expect(manifest.antivirus[ruleKey].duration).toBeGreaterThan(1.0);
    expect(manifest.antivirus[existingKey].duration).toBeGreaterThan(2.0);

    const keys = Object.keys(manifest.antivirus);
    expect(keys).toEqual([...keys].sort());
    expect(fs.readdirSync(outDir).filter(f => f.endsWith('.tmp'))).toEqual([]);
  });

  it('retries with exponential backoff on 429 and 500 responses', async () => {
    const tmp = makeTempDir();
    const contentDir = path.join(tmp, 'content');
    const outDir = path.join(tmp, 'out');
    const castPath = path.join(tmp, 'gemini-cast.json');
    writeMiniContent(contentDir);
    writeMiniCast(castPath);

    let attempts = 0;
    const sleeps: number[] = [];

    const env: Env = {
      apiKey: 'KEY_RETRY',
      contentDir,
      outDir,
      castPath,
      fetch: (async () => {
        attempts++;
        if (attempts === 1) return new Response(JSON.stringify({ error: { message: 'rate limit' } }), { status: 429 });
        if (attempts === 2) return new Response(JSON.stringify({ error: { message: 'internal' } }), { status: 500 });
        return fakeInteractionsResponse(new Uint8Array([82, 73, 70, 70]));
      }) as typeof fetch,
      transcode: async () => fakeMp3(1.0),
      log: () => {},
      sleep: async ms => { sleeps.push(ms); },
    };

    const res = await run(parseArgs(['--speaker', 'omnidyne', '--sample', '--use-prebuilt']), env);
    expect(res.rendered).toBe(1);
    expect(res.failed).toBe(0);
    expect(attempts).toBe(3);
    expect(sleeps).toEqual([2000, 4000]);
  });

  it('stops fatally on 401/403 while preserving already-rendered clips and never leaking API key', async () => {
    const tmp = makeTempDir();
    const contentDir = path.join(tmp, 'content');
    const outDir = path.join(tmp, 'out');
    const castPath = path.join(tmp, 'gemini-cast.json');
    writeMiniContent(contentDir);
    writeMiniCast(castPath);

    let callCount = 0;
    const logs: string[] = [];

    const env: Env = {
      apiKey: 'ULTRA_SECRET_GEMINI_TOKEN',
      contentDir,
      outDir,
      castPath,
      fetch: (async () => {
        callCount++;
        if (callCount === 1) return fakeInteractionsResponse(new Uint8Array([82, 73, 70, 70]));
        return new Response(
          JSON.stringify({ error: { status: 'PERMISSION_DENIED', message: 'API key invalid' } }),
          { status: 403 },
        );
      }) as typeof fetch,
      transcode: async () => fakeMp3(1.1),
      log: s => logs.push(s),
      sleep: async () => {},
    };

    const res = await run(parseArgs(['--speaker', 'antivirus', '--concurrency', '1']), env);
    expect(res.rendered).toBe(1);
    expect(res.failed).toBe(1);
    expect(callCount).toBe(2); // stopped immediately after 403, did not call remaining 3 lines
    expect(proc.exitCode).toBe(1);

    // The 1 clip rendered before 403 is safely persisted in manifest.json and on disk.
    const manifest = JSON.parse(fs.readFileSync(path.join(outDir, 'manifest.json'), 'utf8')) as Record<
      string,
      Record<string, { file: string; duration: number }>
    >;
    expect(Object.keys(manifest.antivirus)).toHaveLength(1);
    const savedFile = Object.values(manifest.antivirus)[0].file;
    expect(fs.existsSync(path.join(outDir, savedFile))).toBe(true);

    // Key never leaked in logs.
    expect(logs.join('\n')).not.toContain('ULTRA_SECRET_GEMINI_TOKEN');
  });

  it('honors --use-prebuilt, --max-clips, and --no-prune vs stale clip pruning', async () => {
    const tmp = makeTempDir();
    const contentDir = path.join(tmp, 'content');
    const outDir = path.join(tmp, 'out');
    const castPath = path.join(tmp, 'gemini-cast.json');
    writeMiniContent(contentDir);
    const cast = writeMiniCast(castPath);
    cast.speakers.omnidyne.voice_id = 'voice_custom_omni';
    fs.writeFileSync(castPath, JSON.stringify(cast, null, 2));

    // Seed a stale clip on disk that matches no current line.
    fs.mkdirSync(path.join(outDir, 'omnidyne'), { recursive: true });
    const stalePath = path.join(outDir, 'omnidyne', 'stale99.mp3');
    fs.writeFileSync(stalePath, fakeMp3(0.5));

    const voicesUsed: string[] = [];
    const env: Env = {
      apiKey: 'KEY_FLAGS',
      contentDir,
      outDir,
      castPath,
      fetch: (async (_input: string | URL | Request, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          generation_config: { speech_config: [{ voice: string }] };
        };
        voicesUsed.push(body.generation_config.speech_config[0].voice);
        return fakeInteractionsResponse(new Uint8Array([82, 73, 70, 70]));
      }) as typeof fetch,
      transcode: async () => fakeMp3(0.9),
      log: () => {},
      sleep: async () => {},
    };

    // --no-prune + --max-clips 1 + --use-prebuilt keeps stale clip and uses prebuilt voice.
    const r1 = await run(parseArgs(['--speaker', 'omnidyne', '--use-prebuilt', '--max-clips', '1', '--no-prune']), env);
    expect(r1.rendered).toBe(1);
    expect(r1.pruned).toBe(0);
    expect(voicesUsed).toEqual(['Zephyr']);
    expect(fs.existsSync(stalePath)).toBe(true);

    // Without --no-prune, stale clip is removed and remaining missing line is rendered with custom voice_id.
    const r2 = await run(parseArgs(['--speaker', 'omnidyne']), env);
    expect(r2.rendered).toBe(1);
    expect(r2.preserved).toBe(1);
    expect(r2.pruned).toBe(1);
    expect(voicesUsed).toEqual(['Zephyr', 'voice_custom_omni']);
    expect(fs.existsSync(stalePath)).toBe(false);
  });

  it('--replace-local re-renders clips made by voices-local and clears them from its ledger', async () => {
    const tmp = makeTempDir();
    const contentDir = path.join(tmp, 'content');
    const outDir = path.join(tmp, 'out');
    const castPath = path.join(tmp, 'gemini-cast.json');
    const ledgerPath = path.join(tmp, 'rendered.json');
    writeMiniContent(contentDir);
    writeMiniCast(castPath);

    // Every omnidyne line already on disk: two from Gemini, one from the local GPU (flagged).
    const { jobs } = await loadAllJobs(contentDir);
    const omni = jobs.filter(j => j.speaker === 'omnidyne');
    expect(omni.length).toBeGreaterThanOrEqual(2);
    fs.mkdirSync(path.join(outDir, 'omnidyne'), { recursive: true });
    for (const j of omni) fs.writeFileSync(path.join(outDir, j.file), fakeMp3(1));
    const local = omni[0];
    fs.writeFileSync(ledgerPath, JSON.stringify({ omnidyne: { [local.key]: { engine: 'chatterbox', flagged: true } } }));

    let calls = 0;
    const env: Env = {
      apiKey: 'KEY_LOCAL',
      contentDir,
      outDir,
      castPath,
      localLedgerPath: ledgerPath,
      fetch: (async () => { calls++; return fakeInteractionsResponse(new Uint8Array([82, 73, 70, 70])); }) as typeof fetch,
      transcode: async () => fakeMp3(1.2),
      log: () => {},
      sleep: async () => {},
    };

    // Without the flag, local clips are preserved like any other clip.
    const r0 = await run(parseArgs(['--speaker', 'omnidyne', '--use-prebuilt', '--no-prune']), env);
    expect(r0.rendered).toBe(0);

    // --replace-local=flagged renders exactly the flagged local clip and drops it from the ledger.
    const r1 = await run(parseArgs(['--speaker', 'omnidyne', '--use-prebuilt', '--no-prune', '--replace-local=flagged']), env);
    expect(r1.rendered).toBe(1);
    expect(calls).toBe(1);
    const ledger = JSON.parse(fs.readFileSync(ledgerPath, 'utf8')) as Record<string, Record<string, unknown>>;
    expect(ledger.omnidyne[local.key]).toBeUndefined();

    // Nothing left to replace.
    const r2 = await run(parseArgs(['--speaker', 'omnidyne', '--use-prebuilt', '--no-prune', '--replace-local']), env);
    expect(r2.rendered).toBe(0);
  });

  it('stops fatally on 401 during --design-voices while keeping voices already persisted', async () => {
    const tmp = makeTempDir();
    const contentDir = path.join(tmp, 'content');
    const outDir = path.join(tmp, 'out');
    const castPath = path.join(tmp, 'gemini-cast.json');
    writeMiniContent(contentDir);
    writeMiniCast(castPath);

    let count = 0;
    const env: Env = {
      apiKey: 'BAD_KEY_401',
      contentDir,
      outDir,
      castPath,
      fetch: (async () => {
        count++;
        if (count === 1) {
          return new Response(JSON.stringify({ id: 'voice_first_saved' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ error: { message: 'Unauthorized' } }), { status: 401 });
      }) as typeof fetch,
      transcode: async () => fakeMp3(1.0),
      log: () => {},
      sleep: async () => {},
    };

    const res = await run(parseArgs(['--design-voices', '--speaker', 'antivirus,watchdog,ghost']), env);
    expect(res.designed).toBe(1);
    expect(res.failed).toBe(1);
    expect(count).toBe(2);
    expect(proc.exitCode).toBe(1);

    const persisted = JSON.parse(fs.readFileSync(castPath, 'utf8')) as Cast;
    expect(persisted.speakers.antivirus.voice_id).toBe('voice_first_saved');
    expect(persisted.speakers.watchdog.voice_id).toBe('');
  });
});
