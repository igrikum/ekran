/**
 * Голосовой ввод в поле сообщения: что есть на этом компьютере и распознавание через whisper.cpp.
 *
 *  GET  /api/voice             — что есть: whisper-cli, модель, ffmpeg, платформа, идёт ли запись и скачивание
 *  POST /api/voice/transcribe  — звук из браузера (тело — сам звук) → текст
 *  POST /api/voice/rec         — {action:'start'|'stop'|'cancel'}: запись микрофоном на стороне сервера (ffmpeg) → текст при stop
 *  POST /api/voice/model       — {action:'download'|'cancel'}: скачать модель Whisper в ~/.ekran/models
 *  POST /api/voice/dictate     — Mac: включить системную диктовку в переднем приложении, как клавиша микрофона
 *
 * Запись на сервере нужна там, где странице микрофон не дают (панель рядом с чатом Claude).
 * Временные файлы — в системной временной папке, удаляются сразу после распознавания.
 *
 * Для проверки: SCREEN_VOICE_PATH — где искать программы (вместо PATH), SCREEN_VOICE_MODELS — папки с моделями
 * (через «:»), SCREEN_VOICE_DIR — куда качать модель, SCREEN_VOICE_URL — откуда качать, SCREEN_VOICE_MIC — устройство ffmpeg.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const MODEL_URL = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin';
const MODEL_SIZE = 574_041_195;
const MAX_REC = 300; // секунд: запись на сервере длиннее пяти минут не идёт
const home = () => process.env.HOME ?? os.homedir();
const modelsHome = () => (process.env.SCREEN_VOICE_DIR ? path.resolve(process.env.SCREEN_VOICE_DIR) : path.join(home(), '.ekran', 'models'));

/** Программа по имени: PATH и обычные места Homebrew (экран может быть запущен без PATH пользователя). */
function which(name: string): string | null {
  const dirs = (process.env.SCREEN_VOICE_PATH ?? `${process.env.PATH ?? ''}:/opt/homebrew/bin:/usr/local/bin`).split(path.delimiter).filter(Boolean);
  const exe = process.platform === 'win32' ? [`${name}.exe`, name] : [name];
  for (const d of dirs)
    for (const e of exe) {
      const f = path.join(d, e);
      try {
        fs.accessSync(f, fs.constants.X_OK);
        if (fs.statSync(f).isFile()) return f;
      } catch {
        /* нет здесь */
      }
    }
  return null;
}

/** Лучшая модель на диске. Модели *.en понимают только английский — для русского не годятся. */
function findModel(): { name: string; file: string; size: number } | null {
  const dirs = process.env.SCREEN_VOICE_MODELS
    ? process.env.SCREEN_VOICE_MODELS.split(':').filter(Boolean)
    : [path.join(home(), '.local', 'share', 'whisper'), path.join(home(), '.cache', 'whisper-cpp'), path.join(home(), '.cache', 'whisper')];
  const rank = (n: string) => (/large-v3-turbo/.test(n) ? 0 : /large/.test(n) ? 1 : /medium/.test(n) ? 2 : /small/.test(n) ? 3 : /base/.test(n) ? 4 : /tiny/.test(n) ? 5 : 6);
  const found: { name: string; file: string; size: number }[] = [];
  for (const d of [...dirs, modelsHome()]) {
    let names: string[] = [];
    try {
      names = fs.readdirSync(d);
    } catch {
      continue;
    }
    for (const n of names) {
      if (!/^ggml-.+\.bin$/.test(n) || /\.en(-q\d.*)?\.bin$/.test(n) || /[.-]en\.bin$/.test(n)) continue;
      const file = path.join(d, n);
      try {
        const size = fs.statSync(file).size;
        if (size > 1000) found.push({ name: n.replace(/^ggml-/, '').replace(/\.bin$/, ''), file, size });
      } catch {
        /* файл пропал */
      }
    }
  }
  found.sort((a, b) => rank(a.name) - rank(b.name) || b.size - a.size);
  return found[0] ?? null;
}

const run = (cmd: string, args: string[], timeoutMs: number) =>
  new Promise<{ code: number | null; out: string; err: string }>((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    p.stdout.on('data', (c) => (out += c));
    p.stderr.on('data', (c) => (err = (err + c).slice(-20_000)));
    const timer = setTimeout(() => p.kill('SIGKILL'), timeoutMs);
    p.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    p.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, out, err });
    });
  });

/** Громкость записи: macOS без разрешения на микрофон не выдаёт ошибку, а пишет тишину. */
async function loudness(ffmpeg: string, wav: string): Promise<number> {
  const r = await run(ffmpeg, ['-hide_banner', '-nostats', '-i', wav, '-af', 'volumedetect', '-f', 'null', '-'], 30_000);
  const m = /max_volume:\s*(-?[\d.]+|-inf)/.exec(r.err);
  return !m || m[1] === '-inf' ? -Infinity : Number(m[1]);
}

/**
 * Какое приложение macOS спрашивает о разрешениях за этот сервер — его и надо включить в «Конфиденциальности».
 * Обычно это приложение, из которого запущен экран (Терминал). Claude отделяет запущенные им программы своим
 * помощником disclaimer — тогда отвечает та программа, что запущена прямо под ним (у экрана это node: у пользователя
 * в списке «Универсального доступа» стоит именно «node»). top — верхнее приложение в цепочке (Claude): его называем рядом.
 */
let host: { name: string; top: string | null } | null = null;
function hostApp() {
  if (host) return host;
  const chain: string[] = [];
  try {
    let pid = process.pid;
    for (let i = 0; i < 30 && pid > 1; i++) {
      const [pp, ...rest] = execFileSync('ps', ['-o', 'ppid=,comm=', '-p', String(pid)], { encoding: 'utf8' }).trim().split(/\s+/);
      chain.push(rest.join(' '));
      pid = Number(pp);
    }
  } catch {
    /* ps недоступен — назовём по себе */
  }
  const appOf = (comm: string) => /\/([^/]+)\.app\/Contents\/MacOS\//.exec(comm)?.[1];
  const top = chain.map(appOf).filter(Boolean).at(-1) ?? null;
  const d = chain.findIndex((c) => /\/Helpers\/disclaimer$/.test(c));
  const name = d > 0 ? (appOf(chain[d - 1]) ?? path.basename(process.execPath)) : (top ?? path.basename(process.execPath));
  host = { name, top: top && top !== name ? top : null };
  return host;
}
/** «node» (его запускает Claude) — так человек найдёт его в списке и поймёт, откуда он. */
const hostLabel = (en: boolean) => {
  const h = hostApp();
  return h.top ? (en ? `“${h.name}” (started by ${h.top})` : `«${h.name}» (его запускает ${h.top})`) : en ? `“${h.name}”` : `«${h.name}»`;
};
/**
 * Языки системной диктовки macOS и раскладка — только чтение настроек. Когда языков диктовки несколько, macOS берёт
 * язык по раскладке клавиатуры; у своей (не Apple) раскладки языка нет — тогда диктовка может услышать английский.
 */
let dictCache: { at: number; v: { langs: string[] | null; layout: string | null; layoutRu: boolean } } | null = null;
function dictationInfo() {
  if (dictCache && Date.now() - dictCache.at < 30_000) return dictCache.v;
  const read = (domain: string, key: string) => {
    try {
      return execFileSync('/usr/bin/defaults', ['read', domain, key], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    } catch {
      return null;
    }
  };
  const raw = read('com.apple.speech.recognition.AppleSpeechRecognition.prefs', 'DictationIMPreferredLanguageIdentifiers');
  const langs = raw ? [...raw.matchAll(/"?([a-z]{2,3}[_-][A-Za-z]{2,4})"?/g)].map((m) => m[1].replace('_', '-')) : null;
  const layout = read('com.apple.HIToolbox', 'AppleCurrentKeyboardLayoutInputSourceID')?.trim() || null;
  const v = { langs: langs?.length ? langs : null, layout, layoutRu: !!layout && /^com\.apple\.keylayout\.Russian/i.test(layout) };
  dictCache = { at: Date.now(), v };
  return v;
}
type Fix = 'accessibility' | 'microphone' | 'automation';
const fixable = (msg: string, fix: Fix) => Object.assign(new Error(msg), { fix });
const PANES = { accessibility: 'Privacy_Accessibility', microphone: 'Privacy_Microphone', automation: 'Privacy_Automation' } as const;

/**
 * Системная диктовка macOS — то же, что клавиша микрофона: нажимаем в переднем приложении пункт меню
 * «Правка → Начать диктовку…». Пункт ищется по слову «диктовка» на нескольких языках (во время диктовки он
 * называется «Остановить диктовку» — второе нажатие её выключает).
 * Ошибку чтения меню скрипт возвращает текстом с кодом («err:<код>:<приложение>:<текст>»): код -1719 бывает
 * и у «нет Универсального доступа», и у «нет такого меню» — различить можно только по тексту.
 */
const DICTATE = `
set keys to {"Dictation", "иктовк", "Diktat", "Dictée", "Dictado", "Dettatura", "Dictar"}
tell application "System Events"
  set p to first application process whose frontmost is true
  set pn to name of p
  try
    set bars to menu bar items of menu bar 1 of p
  on error msg number n
    return "err:" & n & ":" & pn & ":" & msg
  end try
  repeat with mbi in bars
    try
      set m to menu 1 of mbi
      set ns to name of every menu item of m
      repeat with i from 1 to count of ns
        set n to item i of ns
        if n is not missing value then
          repeat with k in keys
            if n contains (k as text) then
              click menu item i of m
              return "ok:" & n
            end if
          end repeat
        end if
      end repeat
    end try
  end repeat
  return "none:" & pn
end tell`;

/** По тексту ошибки osascript — какого разрешения не хватает. */
export function osaProblem(text: string): 'accessibility' | 'automation' | null {
  if (/-25211|assistive access|not allowed assistive|Упрощенного доступа|универсального доступа|не разрешен/i.test(text) && !/Apple ?events|Apple-событ/i.test(text)) return 'accessibility';
  if (/-1743|not authori[sz]ed to send Apple events|Apple-событ|Apple events/i.test(text)) return 'automation';
  return null;
}

export function createVoice(log: (seconds: number | undefined, how: string) => void) {
  /** Сообщения — на языке экрана: страница присылает его с каждым запросом. */
  const T = (lang: unknown, ru: string, en: string) => (lang === 'en' ? en : ru);
  const noMic = (lang: unknown) => fixable(T(lang, `Нужен доступ к микрофону для ${hostLabel(false)} — включи его в настройках`, `Microphone access is needed for ${hostLabel(true)} — turn it on in Settings`), 'microphone');
  let rec: { proc: ChildProcess; dir: string; wav: string; started: number; err: string; exited: boolean; timer: NodeJS.Timeout } | null = null;
  let download: { got: number; total: number; error?: string; errorEn?: string; abort: AbortController; done?: boolean } | null = null;

  const status = (lang?: unknown) => {
    const model = findModel();
    const whisper = which('whisper-cli');
    const ffmpeg = which('ffmpeg');
    return {
      platform: process.platform,
      whisper: !!whisper,
      ffmpeg: !!ffmpeg,
      model: model ? { name: model.name, size: model.size } : null,
      // запись на сервере умеем только на Mac (ffmpeg + avfoundation)
      serverMic: process.platform === 'darwin' && !!ffmpeg,
      ...(process.platform === 'darwin' ? { dictation: dictationInfo() } : {}),
      rec: rec ? { seconds: Math.round((Date.now() - rec.started) / 1000) } : null,
      download: download ? { got: download.got, total: download.total, ...(download.error ? { error: T(lang, download.error, download.errorEn ?? download.error) } : {}), ...(download.done ? { done: true } : {}) } : null,
      offer: { name: path.basename(new URL(process.env.SCREEN_VOICE_URL ?? MODEL_URL).pathname), size: process.env.SCREEN_VOICE_URL ? 0 : MODEL_SIZE, host: new URL(process.env.SCREEN_VOICE_URL ?? MODEL_URL).host, dir: modelsHome().replace(home(), '~') },
    };
  };

  /** wav 16 кГц моно → текст. */
  /** speech — язык речи (ru, en или auto); ui — язык экрана, на нём сообщения. */
  const whisperWav = async (wav: string, ui: unknown, speech: unknown) => {
    const bin = which('whisper-cli');
    const model = findModel();
    if (!bin) throw new Error(T(ui, 'Нет программы whisper-cli — установи: brew install whisper-cpp', 'whisper-cli is missing — install it: brew install whisper-cpp'));
    if (!model) throw new Error(T(ui, 'Нет модели Whisper — скачай её в меню кнопки (правый клик)', 'No Whisper model — download it from the button menu (right-click)'));
    const threads = String(Math.max(2, Math.min(8, os.cpus().length - 2)));
    const r = await run(bin, ['-m', model.file, '-l', langOf(speech), '-t', threads, '-nt', '-np', '-f', wav], 180_000);
    if (r.code !== 0) throw new Error(`${T(ui, 'Whisper не справился', 'Whisper failed')}: ${r.err.trim().split('\n').at(-1)?.slice(0, 160) ?? 'код ' + r.code}`);
    // [BLANK_AUDIO], [музыка] и подобные пометки — не слова
    const text = r.out.replace(/\[[^\]]*\]|\((?:музыка|music|аплодисменты|applause)\)/gi, ' ').replace(/\s+/g, ' ').trim();
    // Whisper «слышит» тишину как привычные фразы из видео: «Thank you.», «Продолжение следует…», «Субтитры сделал…» — это не слова
    const ghost = /^(thank you( (very much|for watching))?|thanks for watching|you|bye|спасибо( за (просмотр|внимание))?|продолжение следует|субтитры (сделал|создавал|делал)[^.]*|редактор субтитров[^.]*|до (свидания|встречи)|пока)[.!…\s]*$/i;
    return ghost.test(text) ? '' : text;
  };

  const langOf = (v: unknown) => (v === 'en' ? 'en' : v === 'auto' ? 'auto' : 'ru');
  const secondsOf = (wav: string) => {
    try {
      return Math.max(0, (fs.statSync(wav).size - 44) / 32000); // 16 кГц × 2 байта, моно
    } catch {
      return 0;
    }
  };

  /** Звук из браузера (webm/ogg/mp4) → текст. */
  const transcribe = async (audio: Buffer, lang: unknown, speech: unknown) => {
    const ffmpeg = which('ffmpeg');
    if (!ffmpeg) throw new Error(T(lang, 'Нет программы ffmpeg — установи: brew install ffmpeg', 'ffmpeg is missing — install it: brew install ffmpeg'));
    if (audio.length < 200) throw new Error(T(lang, 'Запись пустая', 'The recording is empty'));
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ekran-voice-'));
    try {
      const src = path.join(dir, 'in.audio');
      const wav = path.join(dir, 'in.wav');
      fs.writeFileSync(src, audio);
      const c = await run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-i', src, '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', wav], 60_000);
      if (c.code !== 0) throw new Error(T(lang, 'Не удалось прочитать запись', 'Could not read the recording'));
      // в тишине Whisper сочиняет («Продолжение следует…») — лучше честно сказать, что ничего не слышно
      if ((await loudness(ffmpeg, wav)) <= -70) throw new Error(T(lang, 'Микрофон ничего не услышал', 'The microphone heard nothing'));
      const text = await whisperWav(wav, lang, speech);
      log(secondsOf(wav), 'whisper');
      return { text };
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  };

  const dropRec = () => {
    if (!rec) return;
    clearTimeout(rec.timer);
    if (!rec.exited) rec.proc.kill('SIGKILL');
    fs.rmSync(rec.dir, { recursive: true, force: true });
    rec = null;
  };

  /**
   * Запись с микрофона — только с согласия человека (находка обзора 30.11: скрипт на странице мог бы начать запись сам).
   * Согласие спрашивает сама система Mac, отдельным окном: страница нажать в нём ничего не может.
   * Спрашивает один раз; ответ «Разрешить» лежит в домашней папке, вне данных экрана, — оттуда страница его не подделает.
   * Отказ не запоминается: в следующий раз окно спросит снова.
   */
  const grantFile = process.env.SCREEN_VOICE_GRANT || path.join(os.homedir(), '.ekran', 'mic-ok.json');
  let asking: Promise<boolean> | null = null;
  const micAllowed = (lang: unknown): Promise<boolean> => {
    if (process.env.SCREEN_VOICE_OK === '1') return Promise.resolve(true);
    try {
      if (JSON.parse(fs.readFileSync(grantFile, 'utf8')).ok === true) return Promise.resolve(true);
    } catch {
      /* ещё не спрашивали */
    }
    // одно окно на все нажатия: второй щелчок по микрофону, пока окно открыто, ждёт того же ответа
    asking ??= new Promise<boolean>((resolve) => {
      const yes = T(lang, 'Разрешить', 'Allow');
      const no = T(lang, 'Не разрешать', 'Don’t allow');
      const text = T(
        lang,
        'Экран хочет записывать звук с микрофона этого Mac, когда ты нажимаешь на микрофон. Запись идёт только до нажатия «стоп» и сразу превращается в текст.',
        'The Screen wants to record from this Mac’s microphone when you press the mic button. It records only until you press stop and turns the sound into text right away.',
      );
      const done = (ok: boolean) => {
        asking = null;
        if (ok) {
          try {
            fs.mkdirSync(path.dirname(grantFile), { recursive: true });
            fs.writeFileSync(grantFile, JSON.stringify({ ok: true, at: new Date().toISOString() }, null, 2));
          } catch {
            /* не записалось — спросим ещё раз в следующий запуск */
          }
        }
        resolve(ok);
      };
      // проба без окна: в проверках ответ задаётся заранее
      if (process.env.SCREEN_VOICE_ASK) return done(process.env.SCREEN_VOICE_ASK === 'allow');
      const q = (v: string) => `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
      const script = `display dialog ${q(text)} with title ${q(T(lang, 'Экран Claude: микрофон', 'Claude Screen: microphone'))} buttons {${q(no)}, ${q(yes)}} default button ${q(no)} cancel button ${q(no)} with icon caution giving up after 120`;
      let out = '';
      const p = spawn('osascript', ['-e', script], { stdio: ['ignore', 'pipe', 'ignore'] });
      p.stdout!.on('data', (c) => (out += c));
      p.on('error', () => done(false));
      p.on('close', (code) => done(code === 0 && out.includes(`button returned:${yes}`) && !/gave up:true/.test(out)));
    });
    return asking;
  };

  const recAction = async (action: unknown, lang: unknown, speech?: unknown) => {
    if (action === 'cancel') {
      dropRec();
      return { ok: true };
    }
    if (action === 'start') {
      if (process.platform !== 'darwin') throw new Error(T(lang, 'Запись на стороне экрана есть только на Mac', 'The Screen records by itself only on a Mac'));
      const ffmpeg = which('ffmpeg');
      if (!ffmpeg) throw new Error(T(lang, 'Нет программы ffmpeg — установи: brew install ffmpeg', 'ffmpeg is missing — install it: brew install ffmpeg'));
      if (!(await micAllowed(lang))) throw new Error(T(lang, 'Запись с микрофона не разрешена. Нажми на микрофон ещё раз и выбери «Разрешить» в окне системы', 'Recording is not allowed. Press the mic again and choose “Allow” in the system dialog'));
      dropRec();
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ekran-voice-'));
      const wav = path.join(dir, 'rec.wav');
      const mic = process.env.SCREEN_VOICE_MIC ?? ':default';
      const proc = spawn(ffmpeg, ['-hide_banner', '-nostats', '-loglevel', 'error', '-y', '-f', 'avfoundation', '-i', mic, '-t', String(MAX_REC), '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', wav], { stdio: ['pipe', 'ignore', 'pipe'] });
      const r = { proc, dir, wav, started: Date.now(), err: '', exited: false, timer: setTimeout(() => dropRec(), (MAX_REC + 120) * 1000) };
      rec = r;
      proc.stderr!.on('data', (c) => (r.err = (r.err + c).slice(-4000)));
      proc.on('error', (e) => {
        r.err += String(e);
        r.exited = true;
      });
      proc.on('close', () => (r.exited = true));
      // если ffmpeg не открыл микрофон, он выходит сразу — ждём чуть-чуть, чтобы сказать об этом на старте
      await new Promise((res) => setTimeout(res, 500));
      if (r.exited) {
        console.warn(`[экран] голос: ffmpeg не открыл микрофон ${mic}: ${r.err.trim()}`);
        dropRec();
        // ffmpeg не различает «нет доступа» и «нет устройства» (оба — Input/output error), поэтому совет общий
        throw fixable(T(lang, `Микрофон не открылся — проверь доступ к микрофону для ${hostLabel(false)}`, `The microphone did not open — check microphone access for ${hostLabel(true)}`), 'microphone');
      }
      return { ok: true, max: MAX_REC };
    }
    if (action === 'stop') {
      const r = rec;
      if (!r) throw new Error(T(lang, 'Запись не идёт', 'Not recording'));
      clearTimeout(r.timer);
      if (!r.exited) {
        // «q» — штатная остановка ffmpeg: он дописывает заголовок файла
        await new Promise<void>((res) => {
          const t = setTimeout(() => {
            r.proc.kill('SIGINT');
            res();
          }, 3000);
          r.proc.once('close', () => {
            clearTimeout(t);
            res();
          });
          try {
            r.proc.stdin!.write('q');
          } catch {
            r.proc.kill('SIGINT');
          }
        });
        await new Promise((res) => setTimeout(res, 50));
      }
      rec = null;
      try {
        const ffmpeg = which('ffmpeg')!;
        const seconds = secondsOf(r.wav);
        if (!fs.existsSync(r.wav) || seconds < 0.2) throw new Error(T(lang, 'Запись пустая', 'The recording is empty'));
        if ((await loudness(ffmpeg, r.wav)) <= -90) throw noMic(lang);
        const text = await whisperWav(r.wav, lang, speech);
        log(seconds, 'mac-mic');
        return { text, seconds: Math.round(seconds) };
      } finally {
        fs.rmSync(r.dir, { recursive: true, force: true });
      }
    }
    throw new Error('запись: start, stop или cancel');
  };

  const modelAction = (action: unknown, lang?: unknown) => {
    if (action === 'cancel') {
      download?.abort.abort();
      download = null;
      return { ok: true };
    }
    if (action !== 'download') throw new Error('модель: download или cancel');
    if (download && !download.error && !download.done) return { ok: true, already: true };
    const url = process.env.SCREEN_VOICE_URL ?? MODEL_URL;
    const name = path.basename(new URL(url).pathname);
    if (!/^ggml-[\w.-]+\.bin$/.test(name)) throw new Error('странное имя модели');
    const dirTo = modelsHome();
    fs.mkdirSync(dirTo, { recursive: true });
    const part = path.join(dirTo, `${name}.part`);
    const d: NonNullable<typeof download> = { got: 0, total: process.env.SCREEN_VOICE_URL ? 0 : MODEL_SIZE, abort: new AbortController() };
    download = d;
    void (async () => {
      try {
        const res = await fetch(url, { signal: d.abort.signal, redirect: 'follow' });
        if (!res.ok || !res.body) throw new Error(`сервер ответил ${res.status}`);
        d.total = Number(res.headers.get('content-length')) || d.total;
        const body = Readable.fromWeb(res.body as any);
        body.on('data', (c: Buffer) => (d.got += c.length));
        await pipeline(body, fs.createWriteStream(part));
        if (d.total && d.got !== d.total) throw new Error('файл пришёл не целиком');
        fs.renameSync(part, path.join(dirTo, name));
        d.done = true;
        // через минуту отметка о готовой загрузке больше не нужна
        setTimeout(() => {
          if (download === d) download = null;
        }, 60_000);
      } catch (e) {
        fs.rmSync(part, { force: true });
        if (d.abort.signal.aborted) return;
        d.error = `Не скачалось: ${(e as Error).message}`;
        d.errorEn = `Download failed: ${(e as Error).message}`;
      }
    })();
    return { ok: true };
  };

  const dictate = async (lang?: unknown) => {
    if (process.platform !== 'darwin') throw new Error(T(lang, 'Системная диктовка из кнопки есть только на Mac', 'System dictation from the button works only on a Mac'));
    const r = await run('/usr/bin/osascript', ['-e', DICTATE], 15_000);
    const out = r.out.trim();
    const errText = r.code !== 0 ? r.err.trim() : out.startsWith('err:') ? out : '';
    if (errText) {
      // целиком в журнал сервера: если снова не сработает, причину можно прочитать
      console.warn(`[экран] диктовка: osascript ${r.code !== 0 ? `код выхода ${r.code}` : 'ошибка меню'} — ${errText}`);
      const why = osaProblem(errText);
      if (why === 'accessibility') throw fixable(T(lang, `Для диктовки включи ${hostLabel(false)} в Универсальном доступе`, `For dictation, turn on ${hostLabel(true)} in Accessibility`), 'accessibility');
      if (why === 'automation') throw fixable(T(lang, `Разреши ${hostLabel(false)} управлять System Events (Автоматизация)`, `Allow ${hostLabel(true)} to control System Events (Automation)`), 'automation');
      // доступ есть, но у переднего окна нет меню (например, поверх стоит окошко самой диктовки)
      const m = /^err:(-?\d+):([^:]*):/.exec(errText);
      if (m) throw new Error(T(lang, `У «${m[2]}» не нашлось меню (${m[1]}) — нажми в поле и попробуй ещё раз`, `“${m[2]}” has no menu (${m[1]}) — click in the box and try again`));
      throw new Error(`${T(lang, 'Диктовка не включилась', 'Dictation did not start')}: ${errText.split('\n').at(-1)?.slice(0, 140)}`);
    }
    if (out.startsWith('none:')) throw new Error(T(lang, `В меню «${out.slice(5)}» нет пункта диктовки — включи её: Системные настройки → Клавиатура → Диктовка`, `“${out.slice(5)}” has no dictation item — turn it on: System Settings → Keyboard → Dictation`));
    log(undefined, 'mac-dictation');
    return { item: out.replace(/^ok:/, '') };
  };

  /** Открыть нужный раздел «Конфиденциальности» в Системных настройках. Только открывает окно — ничего не меняет. */
  const openSettings = (pane: unknown, lang?: unknown) => {
    if (process.platform !== 'darwin') throw new Error(T(lang, 'Это есть только на Mac', 'Only on a Mac'));
    const id = PANES[pane as keyof typeof PANES];
    if (!id) throw new Error(T(lang, 'какой раздел открыть: accessibility, microphone или automation', 'which pane: accessibility, microphone or automation'));
    spawn('/usr/bin/open', [`x-apple.systempreferences:com.apple.preference.security?${id}`], { stdio: 'ignore', detached: true }).unref();
    return { ok: true };
  };

  return { status, transcribe, recAction, modelAction, dictate, openSettings, stop: dropRec };
}
