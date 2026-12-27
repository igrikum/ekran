/**
 * Экран Claude — файловый «бэкенд» внутри Vite.
 *
 * Источник правды — файлы в screen/data. Плагин:
 *  1) отдаёт их одним снимком:            GET  /api/data
 *  2) отдаёт медиа:                       GET  /media/<file>
 *  3) записывает действия из интерфейса:  POST /api/action
 *  4) следит за папкой и шлёт событие `screen:data` — экран обновляется на лету.
 */
import type { Plugin, ViteDevServer, PreviewServer, Connect } from 'vite';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { execFile, spawn } from 'node:child_process';
import os from 'node:os';
import { acquireAsync, guardVersion, nextMessageNumber, stampSchema, snapshot as backupSnapshot } from '../screen/tools/safety.mjs';
import { createVoice } from './voice';
import { myClaude } from './my-claude';
import { projectsInfo } from './projects';
import { forecast, readUsage } from '../screen/tools/claude-usage.mjs';
import { builtStamp, sourceStamp } from '../screen/tools/build.mjs';
import { frameRate } from '../screen/tools/frames.mjs';
import { openQsOf } from '../src/lib';

const MIME: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.svg': 'image/svg+xml', '.gif': 'image/gif', '.mp4': 'video/mp4', '.webm': 'video/webm',
  '.m4a': 'audio/mp4', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.json': 'application/json',
  '.mov': 'video/quicktime', '.pdf': 'application/pdf', '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8', '.csv': 'text/plain; charset=utf-8',
};

/** Файл из разговора пузыря: не больше 50 МБ (решение 21A). */
const UPLOAD_MAX = 50 * 1024 * 1024;
/**
 * Имя присланного файла — только буквы, цифры, точка, дефис и подчёркивание; без папок, без точки в начале (скрытый файл),
 * не длиннее 80 знаков. Расширение сохраняется, если оно короткое и простое.
 */
/** Ключи доступа и токены в словах пользователя не храним (как hideSecrets в screen.mjs): данные экрана лежат файлами и уходят в копии. */
function hideSecrets(text: string) {
  return String(text)
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[0-9a-f]{24,}\b/gi, '[ключ убран]')
    .replace(/\b(?:sk|pk|rk)[-_](?:live|test|proj|ant|or)?[-_]?[A-Za-z0-9_-]{20,}/g, '[ключ убран]')
    .replace(/\b(?:ghp|gho|ghu|ghs|github_pat)_[A-Za-z0-9_]{20,}/g, '[ключ убран]')
    .replace(/\bAIza[0-9A-Za-z_-]{30,}/g, '[ключ убран]')
    .replace(/\bAKIA[0-9A-Z]{16}\b/g, '[ключ убран]')
    .replace(/\bxox[baprs]-[A-Za-z0-9-]{10,}/g, '[ключ убран]');
}

export const cleanFileName = (raw: unknown) => {
  const base = String(raw ?? '').split(/[\\/]/).pop() ?? '';
  const m = /^(.*?)(\.[a-z0-9]{1,8})?$/i.exec(base.normalize('NFC'));
  const ext = (m?.[2] ?? '').toLowerCase();
  const stem = (m?.[1] ?? '').replace(/[^a-zа-яё0-9._-]+/gi, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 80 - ext.length) || 'file';
  return `${stem}${ext}`;
};

const STATUSES = ['idea', 'new', 'working', 'waiting', 'done', 'blocked'];
// Грязные оранжево-оливковый (60–79) и оливковый (93–117) сдвигаются к оранжевому 55 и салатовому 120 — как в screen.mjs (решение 185).
const cleanHue = (h: number) => (h > 59 && h < 80 ? 55 : h > 92 && h < 118 ? 120 : Math.round(h));

export function screenData(): Plugin {
  let root = process.cwd();
  /** SCREEN_DATA — папка данных второго экрана (другой проект); без неё — основной. */
  const dir = () => (process.env.SCREEN_DATA ? path.resolve(root, process.env.SCREEN_DATA) : path.join(root, 'screen', 'data'));

  const readJson = <T,>(file: string, fallback: T): T => {
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
    } catch {
      return fallback;
    }
  };

  /** Атомарная запись: во временный файл и переименование — вотчер не увидит половину файла. */
  const writeJson = (file: string, data: unknown) => {
    if (path.basename(file) === 'graph.json') stampSchema(data); // номер версии данных — см. SCHEMA в safety.mjs
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n');
    fs.renameSync(tmp, file);
  };

  const listJson = (sub: string) => {
    const d = path.join(dir(), sub);
    if (!fs.existsSync(d)) return [] as string[];
    return fs.readdirSync(d).filter((f) => f.endsWith('.json')).sort().map((f) => path.join(d, f));
  };

  const BOOT = Date.now().toString(36);

  /* ───────────── собранная страница ─────────────
     Раньше экран всегда работал в режиме для разработки: страница шла сотнями несжатых кусков и считалась медленнее
     (обзор 30.11.2026). Теперь, когда есть собранная страница (dist/), сервер отдаёт её. Исходники изменились —
     через несколько спокойных секунд она пересобирается сама, а открытые вкладки перезагружаются.
     Режим для разработки остался: SCREEN_DEV=1 или SCREEN_OFF=1 (пробные экраны) и когда собранной страницы ещё нет. */
  const devOnly = () => process.env.SCREEN_DEV === '1' || process.env.SCREEN_OFF === '1';
  let stampAt = 0;
  let stampVal = '';
  /** Отметка собранной страницы, которую сейчас отдаём; пусто — отдаём исходники. */
  const pageStamp = () => {
    if (devOnly() || !root) return '';
    if (Date.now() - stampAt > 1500) {
      stampAt = Date.now();
      stampVal = builtStamp(root);
    }
    return stampVal;
  };
  const TYPES: Record<string, string> = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
    '.gif': 'image/gif', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.map': 'application/json',
    '.mp4': 'video/mp4', '.webm': 'video/webm', '.m4a': 'audio/mp4', '.mp3': 'audio/mpeg', '.wav': 'audio/wav',
  };
  const builtPage: Connect.NextHandleFunction = (req, res, next) => {
    if ((req.method !== 'GET' && req.method !== 'HEAD') || !pageStamp()) return next();
    let url = '/';
    try {
      url = decodeURIComponent((req.url ?? '/').split('?')[0]);
    } catch {
      return next();
    }
    if (url.startsWith('/api/') || url.startsWith('/media/') || url.startsWith('/__') || url.startsWith('/@')) return next();
    const dist = path.join(root, 'dist');
    const file = path.resolve(dist, url === '/' ? 'index.html' : `.${url}`);
    if (!file.startsWith(dist + path.sep) || path.basename(file).startsWith('.') || !fs.existsSync(file) || !fs.statSync(file).isFile()) return next();
    const html = file.endsWith('.html');
    res.writeHead(200, {
      'Content-Type': TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
      'Content-Length': fs.statSync(file).size,
      // имена собранных кусков меняются с каждой сборкой — их можно помнить долго; саму страницу — нельзя
      'Cache-Control': html ? 'no-store' : url.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
  };

  /* Собранная страница узнаёт о переменах в данных по потоку событий (в режиме для разработки это делает связь Vite). */
  const listeners = new Set<ServerResponse>();
  const tell = () => {
    for (const r of listeners) {
      try {
        r.write('data: 1\n\n');
      } catch {
        listeners.delete(r);
      }
    }
  };
  // Последняя версия на GitHub: раз в сутки один маленький запрос за файлом VERSION, ответ помнится в ~/.ekran.
  // Ничего, кроме самого запроса, не уходит. Нет интернета — плашки просто нет.
  const GITHUB_PAGE = 'https://github.com/igrikum/ekran';
  const GITHUB_VERSION = 'https://raw.githubusercontent.com/igrikum/ekran/main/VERSION';
  const updateCache = path.join(os.homedir(), '.ekran', 'update-check.json');
  let updateAsking = false;
  // Сколько лимитов берёт сам Экран (пузырь limits-meter): итог лежит в attached.limits.json, считает его команда screen limits.
  // Сервер зовёт её в фоне, когда итог старше 10 минут, — страница не ждёт: показывает прошлый итог, новый придёт следующим запросом.
  let limitsBusy = false;
  const LIMITS_EVERY = 10 * 60 * 1000;
  const readLimits = (): { at?: string } | null => {
    try {
      return JSON.parse(fs.readFileSync(path.join(dir(), 'attached.limits.json'), 'utf8'));
    } catch {
      return null;
    }
  };
  // Брошенные «в работе» (пузырь stale-work): пока страница открыта, раз в две минуты программа сама возвращает в очередь
  // задачи, по которым полчаса никто ничего не делал, — даже если ход оборвался и конец хода не сработал
  let idleAt = 0;
  const sweepIdle = () => {
    if (Date.now() - idleAt < 120_000) return;
    idleAt = Date.now();
    try {
      // уборка нужна, только если есть «в работе» или напоминание Claude себе (противоречие «вернётся сам» + «ждёт тебя»)
      if (!/"status":\s*"working"|"who":\s*"claude"/.test(fs.readFileSync(path.join(dir(), 'graph.json'), 'utf8'))) return;
    } catch {
      return;
    }
    execFile(process.execPath, [path.join(root, 'screen', 'tools', 'screen.mjs'), 'idle', '--quiet'], { cwd: root, timeout: 30_000, env: process.env }, () => {});
  };
  const refreshLimits = () => {
    if (limitsBusy) return;
    limitsBusy = true;
    execFile(process.execPath, [path.join(root, 'screen', 'tools', 'screen.mjs'), 'limits', '--quiet'], { cwd: root, timeout: 120_000, env: { ...process.env, SCREEN_OFF: '1' } }, () => {
      limitsBusy = false;
    });
  };
  const latestOnGithub = (force = false): number => {
    let cached: { at?: number; latest?: number } = {};
    try {
      cached = JSON.parse(fs.readFileSync(updateCache, 'utf8'));
    } catch {
      /* ещё не спрашивали */
    }
    if (!updateAsking && (force || !(Date.now() - (cached.at ?? 0) < 24 * 60 * 60 * 1000))) {
      updateAsking = true;
      fetch(GITHUB_VERSION, { signal: AbortSignal.timeout(8000) })
        .then((r) => (r.ok ? r.text() : ''))
        .then((t) => {
          const n = Number(t.trim());
          fs.mkdirSync(path.dirname(updateCache), { recursive: true });
          fs.writeFileSync(updateCache, JSON.stringify({ at: Date.now(), latest: Number.isInteger(n) && n > 0 ? n : (cached.latest ?? 0) }));
        })
        .catch(() => {
          // нет сети — следующая попытка через час, а не на каждом обновлении страницы
          try {
            fs.mkdirSync(path.dirname(updateCache), { recursive: true });
            fs.writeFileSync(updateCache, JSON.stringify({ at: Date.now() - 23 * 60 * 60 * 1000, latest: cached.latest ?? 0 }));
          } catch {
            /* записать некуда — не страшно */
          }
        })
        .finally(() => {
          updateAsking = false;
        });
    }
    return cached.latest ?? 0;
  };

  /* ───────────── снимок данных ─────────────
     Раньше на каждое изменение любого файла (а строка «что делается» меняется на каждое действие Claude) сервер заново
     читал и разбирал ~1100 файлов и отдавал ~8 МБ (ревизия 02.12.2026). Теперь:
      · каждый файл читается заново, только когда изменился (время, размер, номер файла), разобранное помнится;
      · тяжёлые части (граф, сообщения, отчёты, комментарии) имеют свою отметку rev, страница присылает свои (?have=…),
        и сервер кладёт в ответ только изменившиеся части — на шаг Claude уходит пара килобайт служебного.
     Страница со старым кодом ?have не присылает — ей уходит весь снимок, как раньше. */
  type Cached = { sig: string; text: string | null; value?: unknown; problem?: string };
  const fileCache = new Map<string, Cached>();
  const statSig = (file: string): string | null => {
    try {
      const st = fs.statSync(file);
      return st.isFile() ? `${st.mtimeMs}:${st.size}:${st.ino}` : null;
    } catch {
      return null;
    }
  };
  /** Файл одной строкой JSON (без отступов); value — разобранное, если нужно серверу (граф и архив). */
  const cachedJson = (file: string, keepValue = false): Cached | null => {
    const sig = statSig(file);
    if (!sig) {
      fileCache.delete(file);
      return null;
    }
    const was = fileCache.get(file);
    if (was && was.sig === sig && (!keepValue || was.text === null || was.value !== undefined)) return was;
    let entry: Cached;
    try {
      const value = JSON.parse(fs.readFileSync(file, 'utf8'));
      entry = { sig, text: JSON.stringify(value), ...(keepValue ? { value } : {}) };
    } catch (e) {
      entry = { sig, text: null, problem: `${path.relative(root, file)}: ${(e as Error).message}` };
    }
    fileCache.set(file, entry);
    return entry;
  };
  const rev = (sigs: string[]) => createHash('sha1').update(sigs.join('|')).digest('hex').slice(0, 12);
  type Part = { rev: string; text: string; problems: string[] };
  const partCache = new Map<string, Part>();
  /** Список файлов папки: что из них прочитано и чем помечено. Пропавший файл чистится из памяти. */
  const filesOf = (sub: string) => {
    const files = listJson(sub);
    const seen = new Set(files);
    const prefix = path.join(dir(), sub) + path.sep;
    for (const k of fileCache.keys()) if (k.startsWith(prefix) && !seen.has(k)) fileCache.delete(k);
    return files.map((f) => ({ f, c: cachedJson(f) }));
  };
  /** Открытый вопрос пузыря, чей вариант стоит в начале слов человека: «Переделать. ещё 2…» → вопрос с вариантом «Переделать». Один такой — его id. */
  const answerByOption = (bubbleId: string, text: string, list: any[]): string | null => {
    const r = readJson<any>(path.join(dir(), 'reports', `${bubbleId}.json`), null);
    const qs = (r?.blocks ?? []).filter((b: any) => b?.type === 'needs').flatMap((b: any) => b.items ?? []);
    const answered = new Set(list.filter((x: any) => x?.bubbleId === bubbleId && x.author === 'user').flatMap((x: any) => (x.answerTo ? [x.answerTo, ...(x.answersAlso ?? [])] : [])));
    const norm = (v: string) => v.toLowerCase().replace(/ё/g, 'е').replace(/[«»"“”„.,!?:;()…—–-]+/g, ' ').replace(/\s+/g, ' ').trim();
    const said = norm(text);
    const hits = qs.filter((q: any) => q?.id && !q.dropped && !answered.has(q.id) && (q.options ?? []).some((o: any) => {
      const w = norm(String(o ?? ''));
      return w.length >= 2 && (said === w || said.startsWith(w + ' '));
    }));
    return hits.length === 1 ? String(hits[0].id) : null;
  };
  const heavyParts = (): Record<'graph' | 'messages' | 'reports' | 'comments', Part> => {
    const memo = (name: string, sigs: string[], build: () => { text: string; problems: string[] }): Part => {
      const r = rev(sigs);
      const was = partCache.get(name);
      if (was && was.rev === r) return was;
      const p = { rev: r, ...build() };
      partCache.set(name, p);
      return p;
    };
    const gFile = path.join(dir(), 'graph.json');
    const aFile = path.join(dir(), 'archive.json');
    const g = cachedJson(gFile, true);
    const a = cachedJson(aFile, true);
    const graph = memo('graph', [g?.sig ?? '-', a?.sig ?? '-'], () => {
      const problems = [g?.problem, a?.problem].filter((x): x is string => !!x);
      const gv = (g?.value ?? null) as any;
      if (!gv) return { text: 'null', problems };
      // Сжатый архив (screen compact) лежит отдельно, чтобы не раздувать граф. Экрану он нужен для Изнанки.
      const av = (a?.value ?? null) as any;
      if (!Array.isArray(gv.bubbles) || !Array.isArray(av?.bubbles) || !av.bubbles.length) return { text: g!.text!, problems };
      const have = new Set(gv.bubbles.map((b: any) => b.id));
      // разобранный граф в памяти не трогаем: он нужен в следующий раз таким, каким прочитан
      return { text: JSON.stringify({ ...gv, bubbles: [...gv.bubbles, ...av.bubbles.filter((b: any) => !have.has(b.id)).map((b: any) => ({ ...b, compacted: true }))] }), problems };
    });
    const msgs = filesOf('messages');
    const messages = memo('messages', msgs.map(({ f, c }) => `${path.basename(f)}=${c?.sig ?? '-'}`), () => ({
      text: `[${msgs.flatMap(({ c }) => (c?.text && c.text !== 'null' ? [c.text] : [])).join(',')}]`,
      problems: msgs.flatMap(({ c }) => (c?.problem ? [c.problem] : [])),
    }));
    const reps = filesOf('reports');
    const reports = memo('reports', reps.map(({ f, c }) => `${path.basename(f)}=${c?.sig ?? '-'}`), () => ({
      text: `{${reps.flatMap(({ f, c }) => (c?.text && c.text !== 'null' ? [`${JSON.stringify(path.basename(f, '.json'))}:${c.text}`] : [])).join(',')}}`,
      problems: reps.flatMap(({ c }) => (c?.problem ? [c.problem] : [])),
    }));
    const cm = cachedJson(path.join(dir(), 'comments.json'));
    const comments = memo('comments', [cm?.sig ?? '-'], () => ({ text: cm?.text ?? '[]', problems: cm?.problem ? [cm.problem] : [] }));
    return { graph, messages, reports, comments };
  };

  /**
   * Снимок текстом. have — отметки тяжёлых частей, которые у страницы уже есть («g.m.r.c»): совпавшие в ответ не кладутся.
   * Без have — весь снимок (старая страница, первый заход, проверки).
   */
  const snapshotText = (have = ''): string => {
    const heavy = heavyParts();
    const mine = have.split('.');
    const order = ['graph', 'messages', 'reports', 'comments'] as const;
    const light = lightPart([...order.flatMap((k) => heavy[k].problems)]);
    const pieces = order.filter((k, i) => !have || mine[i] !== heavy[k].rev).map((k) => `${JSON.stringify(k)}:${heavy[k].text}`);
    const revs = JSON.stringify(Object.fromEntries(order.map((k) => [k, heavy[k].rev])));
    const rest = JSON.stringify(light).slice(1, -1);
    return `{${[...pieces, `"revs":${revs}`, ...(rest ? [rest] : [])].join(',')}}`;
  };

  /** Правила пользователя — общий список на все проекты, лежит в домашней папке рядом с версиями программы. */
  const readRules = (): unknown[] => {
    try {
      const home = process.env.SCREEN_RELEASES ? path.dirname(path.resolve(process.env.SCREEN_RELEASES)) : path.join(process.env.HOME ?? root, '.ekran');
      const raw = JSON.parse(fs.readFileSync(path.join(home, 'rules.json'), 'utf8'));
      if (Array.isArray(raw)) return raw;
    } catch {
      /* правил ещё нет */
    }
    return [];
  };

  /** Лёгкая часть снимка: служебное (строка «что делается», помощники, сторож), состояние, настройки — читается каждый раз. */
  const lightPart = (heavyProblems: string[]) => {
    const problems: string[] = [...heavyProblems];
    const safe = <T,>(file: string, fallback: T): T => {
      if (!fs.existsSync(file)) return fallback;
      try {
        return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
      } catch (e) {
        problems.push(`${path.relative(root, file)}: ${(e as Error).message}`);
        return fallback;
      }
    };
    const state = safe(path.join(dir(), 'state.json'), {} as unknown);
    const settings = safe(path.join(dir(), 'settings.json'), {} as unknown);
    // Помощники Claude, которые сейчас работают: файл пишут хуки. Нет файла — никто не работает. Старше часа — не показываем.
    let helpers: unknown[] = [];
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(dir(), 'attached.helpers.json'), 'utf8'));
      if (Array.isArray(raw)) helpers = raw.filter((h: any) => Date.now() - +new Date(h?.at) < 60 * 60 * 1000);
    } catch {
      /* файла нет или он пишется в эту секунду */
    }
    // отдельные чаты (sub-chats) — на экране как помощники: значок на пузыре и подсказка «отдельный чат: …»
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(dir(), 'attached.chats.json'), 'utf8'));
      // номер чата в приложении (screen chat link): значок на пузыре открывает сам чат
      let side: { app?: string; bubble?: string }[] = [];
      try {
        const v = JSON.parse(fs.readFileSync(path.join(dir(), 'attached.sidechats.json'), 'utf8'));
        if (Array.isArray(v)) side = v;
      } catch {
        /* привязок нет */
      }
      // чат, который полчаса ничего не делал, не работает — значок «чат работает» гаснет (пузырь stale-work)
      if (Array.isArray(raw)) for (const c of raw) if (c?.bubble && Date.now() - +new Date(c.at) < 30 * 60 * 1000 && !(c.idle && +new Date(c.idle) >= +new Date(c.at))) helpers.push({ id: `chat:${c.session}`, bubble: c.cur && (c.cur === c.bubble || (Array.isArray(c.more) && c.more.includes(c.cur))) ? c.cur : c.bubble, title: c.title, at: c.at, chat: true, app: side.find((x) => x.bubble === c.bubble)?.app });
    } catch {
      /* отдельных чатов нет */
    }
    // Что Claude делает прямо сейчас: строку пишет хук перед каждым действием. Старше 15 минут — уже неправда, не показываем.
    let nowLine: { main?: unknown; helpers?: unknown[] } = {};
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(dir(), 'attached.now.json'), 'utf8'));
      // строка «упёрся в лимит — продолжу в 18:05» живёт до сброса лимита (пузырь find-limit-forecast)
      const live = (x: any) => x && typeof x.text === 'string' && (Date.now() - +new Date(x.at) < 15 * 60 * 1000 || Date.parse(x.until ?? '') > Date.now());
      nowLine = { main: live(raw?.main) ? raw.main : undefined, helpers: Object.values(raw?.helpers ?? {}).filter(live) };
    } catch {
      /* файла нет — сейчас ничего не идёт */
    }
    sweepIdle();
    // Чат ждёт разрешения (perm-notice): плашка наверху и метка на задаче; старше 15 минут — уже неправда
    let perm: unknown = null;
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(dir(), 'attached.perm.json'), 'utf8'));
      if (raw && Date.now() - +new Date(raw.at) < 15 * 60 * 1000) perm = raw;
    } catch {
      /* никто не ждёт */
    }
    // Сторож — программа, которая будит чат, когда пользователь что-то сделал на экране. Жив ли он, экран говорит прямо:
    // от этого зависит, что написано после ответа — «уже берусь» или «увижу при следующем сообщении».
    // «Жив» — значит, ответ на экране дойдёт до чата без сообщения в чат. Это так, если:
    //  · сторож обновляет свою отметку (файл в домашней папке; по номеру процесса судить нельзя — он достаётся чужим программам);
    //  · или идёт ход Claude (его начало и конец отмечают хуки): он сам увидит новое в конце хода;
    //  · или сторож разбудил чат меньше двух минут назад, и ход вот-вот начнётся.
    let watch = { alive: false };
    try {
      const on = (settings as any)?.wake !== false;
      const home = process.env.SCREEN_RELEASES ? path.dirname(path.resolve(process.env.SCREEN_RELEASES)) : path.join(process.env.HOME ?? root, '.ekran');
      const beat = path.join(home, 'run', `watch-${createHash('sha1').update(path.resolve(dir())).digest('hex').slice(0, 12)}.beat`);
      let fresh = false;
      try {
        fresh = Date.now() - fs.statSync(beat).mtimeMs < 8000;
      } catch {
        fresh = false;
      }
      let w: any = {};
      try {
        w = JSON.parse(fs.readFileSync(path.join(dir(), 'attached.watch.json'), 'utf8')) ?? {};
      } catch {
        w = {};
      }
      const within = (iso: unknown, ms: number) => typeof iso === 'string' && Date.now() - +new Date(iso) < ms;
      watch = { alive: on && (fresh || within(w.turn, 90 * 60 * 1000) || within(w.woke, 2 * 60 * 1000)) };
    } catch {
      /* не удалось понять — честнее сказать «не жив» */
    }
    const rules = readRules();
    // Какая версия программы у этого экрана — от неё окно «Что нового» считает, что показать.
    // Подключённый проект: номер, который записала команда update (attached.pin.json), и прежний номер — с него начинается «что нового».
    // Рабочая папка и архив для другого человека: самый большой номер в заметках docs/whats-new.json.
    let version = 0;
    let versionFrom: number | undefined;
    // откуда программа: с полки (подключённый проект), из архива (копия у друга) или рабочая папка разработчика
    let versionKind: 'shelf' | 'archive' | 'working' = 'working';
    try {
      const pin = JSON.parse(fs.readFileSync(path.join(dir(), 'attached.pin.json'), 'utf8'));
      const n = (v: unknown) => (typeof v === 'string' && /^v\d+$/.test(v) ? Number(v.slice(1)) : undefined);
      version = n(pin?.version) ?? 0;
      versionFrom = n(pin?.prev);
      if (version) versionKind = 'shelf';
      // update записал новую версию, а запуск остался на старой папке (в новой нет пакетов; пузырь logic-audit-5):
      // называем ту, что правда работает, — иначе страница говорила «v64», работая на v62
      if (typeof pin?.dir === 'string' && path.resolve(pin.dir) !== path.resolve(root)) {
        const real = n(path.basename(path.resolve(root)));
        if (real && real !== version) {
          console.warn(`[экран] отметка версии ${pin.version}, а работает ${path.basename(root)}: в ${pin.dir} нет пакетов, запуск остался на прежней папке`);
          versionFrom = undefined;
          version = real;
        }
      }
    } catch {
      /* экран не подключён к проекту */
    }
    // архив для другого человека кладёт номер в файл VERSION
    if (!version && !fs.existsSync(path.join(root, 'screen', 'tools', 'export.json'))) {
      try {
        const v = Number(fs.readFileSync(path.join(root, 'VERSION'), 'utf8').trim());
        if (Number.isInteger(v) && v > 0) {
          version = v;
          versionKind = 'archive';
        }
      } catch {
        /* старый архив без номера */
      }
    }
    // рабочая папка: последняя версия на полке (или в заметках) — правки после неё тоже здесь
    if (!version) {
      try {
        const rel = process.env.SCREEN_RELEASES ? path.resolve(process.env.SCREEN_RELEASES) : path.join(process.env.HOME ?? root, '.ekran', 'releases');
        for (const d of fs.existsSync(rel) ? fs.readdirSync(rel) : []) if (/^v\d+$/.test(d)) version = Math.max(version, Number(d.slice(1)));
      } catch {
        /* полки нет */
      }
    }
    if (!version) {
      try {
        const notes = JSON.parse(fs.readFileSync(path.join(root, 'docs', 'whats-new.json'), 'utf8'));
        for (const e of Array.isArray(notes) ? notes : []) if (Number.isInteger(e?.version) && e.version > version) version = e.version;
      } catch {
        /* заметок нет — окно «Что нового» не покажется */
      }
    }
    // Новая версия на GitHub (решение 288): только у копии из архива или с GitHub; рабочая папка и подключённые проекты
    // обновляются с полки по слову пользователя. SCREEN_UPDATE_DEMO=N — показать плашку для проверки вида.
    let update: { current: number; latest: number; page: string } | null = null;
    const demo = Number(process.env.SCREEN_UPDATE_DEMO || 0);
    if ((settings as { updateCheck?: boolean })?.updateCheck !== false && (versionKind === 'archive' || demo)) {
      const current = version || (demo ? demo - 1 : 0);
      const latest = demo || latestOnGithub();
      if (current && latest && latest > current) update = { current, latest, page: GITHUB_PAGE };
    }
    // boot — отметка этого запуска программы: открытая вкладка сверяет её и перезагружается сама, когда программу обновили или перезапустили
    // что каждая задача трогала (решение 233): файлы, которые Claude писал и правил; ведёт хук «сейчас»
    const touched = safe(path.join(dir(), 'touched.json'), {} as unknown);
    // «Мой Claude» и панель «Claude сейчас»: точные проценты лимитов на весь аккаунт (приносит Claude из приложения или строка состояния)
    let plan: unknown = null;
    {
      const u = readUsage() as { plan?: { name?: string | null; windows?: { id: string; pct: number; resetsAt: string | null }[] }; planAt?: string; planSource?: string; hist?: Record<string, [string, number, string][]> } | null;
      // у каждого окна — прогноз «при таком темпе хватит до …» по истории процентов (пузырь find-limit-forecast)
      if (u?.plan?.windows?.length && u.planAt) plan = { name: u.plan.name ?? null, at: u.planAt, source: u.planSource === 'cli' ? 'cli' : 'app', windows: u.plan.windows.map((w) => ({ ...w, ends: forecast(w, { at: u.planAt, hist: u.hist }) })) };
    }
    // Версия файлов, положенных командой media: при том же имени браузер не покажет старое видео из памяти —
    // адрес файла получает ?v=<время правки и размер> (пузырь media-big, 19.12.2026)
    const mediaVer: Record<string, string> = {};
    for (const name of Object.keys(safe(path.join(dir(), 'media', '.from.json'), {} as Record<string, unknown>) ?? {}).slice(0, 5000)) {
      try {
        const st = fs.statSync(path.join(dir(), 'media', name));
        mediaVer[name] = `${Math.round(st.mtimeMs).toString(36)}${st.size.toString(36)}`;
      } catch {
        /* файла уже нет */
      }
    }
    return { state, settings, helpers, now: nowLine, perm, plan, update, touched, watch, rules, mediaVer, problems, serverTime: new Date().toISOString(), boot: `${BOOT}:${pageStamp() || 'dev'}`, version, versionKind, ...(versionFrom ? { versionFrom } : {}) };
  };

  const send = (res: ServerResponse, code: number, body: unknown) => {
    res.statusCode = code;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify(body));
  };

  const readBody = (req: IncomingMessage) =>
    new Promise<any>((resolve, reject) => {
      // куски складываем байтами и превращаем в текст один раз в конце: русская буква — два байта,
      // и на границе куска она рвалась пополам — в длинном тексте появлялись «�» (ночная проверка 27.11)
      const parts: Buffer[] = [];
      let size = 0;
      req.on('data', (c: Buffer) => {
        parts.push(c);
        size += c.length;
        if (size > 800_000) reject(new Error('слишком большой запрос'));
      });
      req.on('end', () => {
        try {
          const raw = Buffer.concat(parts).toString('utf8');
          resolve(raw ? JSON.parse(raw) : {});
        } catch (e) {
          reject(e);
        }
      });
      req.on('error', reject);
    });

  /**
   * Это рабочая папка Экрана — там, где программу делают? Тогда пожелание кнопкой сразу ложится во «Входящие».
   * Признак — список исключений для архива (screen/tools/export.json): в архив для другого человека он не идёт.
   * Подключённый проект (attached.json) и копия из архива копят пожелания до обновления. SCREEN_ARCHIVE=1 — вести себя как копия (для проверки).
   */
  const devHome = () => process.env.SCREEN_ARCHIVE !== '1' && !fs.existsSync(path.join(dir(), 'attached.json')) && fs.existsSync(path.join(root, 'screen', 'tools', 'export.json'));
  const WISH_HEAD = 'Пожелание разработчику (оставлено кнопкой на экране, не в чате): ';

  const uid = (p: string) => `${p}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

  /** Все изменения из интерфейса проходят здесь и сразу попадают в файлы. */
  /**
   * Чтение перед записью: если файл есть, но не читается, запись отменяется.
   * Иначе «не смог прочитать» превращалось бы в «файл пустой», и следующая запись затирала бы его.
   */
  const readStrict = <T,>(file: string, fallback: T): T => {
    if (!fs.existsSync(file)) return fallback;
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
    } catch (e) {
      throw new Error(`${path.relative(root, file)} не читается (${(e as Error).message}) — запись отменена, чтобы не затереть файл. Почини или верни копию: screen backups`);
    }
  };

  /**
   * Отмена (⌘Z). Каждое действие пользователя на экране кладёт сюда обратное действие. Отмена не возвращает файл целиком
   * (так можно затереть то, что за это время записал Claude), а чинит ровно то, что изменил пользователь.
   * Стопка живёт, пока работает экран: после перезапуска отменять нечего.
   */
  const undoStack: { kind: string; title: string; undo: () => void; id?: string }[] = [];

  /**
   * Журнал действий пользователя на экране: что открыл и когда. Без текста — только названия событий, имена пузырей и секунды.
   * Лежит рядом с данными (usage.jsonl), никуда не отправляется. Нужен, чтобы перед новой версией видеть, как работалось со старой.
   */
  const USAGE = new Set(['visit', 'leave', 'open', 'close', 'fold', 'view', 'side', 'time', 'filters', 'settings', 'search', 'summary', 'answer', 'comment', 'accept', 'status', 'wheel', 'whatsnew', 'voice', 'sort', 'wish']);
  const usage = (events: unknown) => {
    try {
      const rows = (Array.isArray(events) ? events : []).slice(0, 200).flatMap((e: any) => {
        if (!e || typeof e !== 'object' || !USAGE.has(e.e)) return [];
        const row: Record<string, unknown> = { at: typeof e.at === 'string' && e.at.length < 40 ? e.at : new Date().toISOString(), e: e.e };
        if (typeof e.b === 'string' && e.b.length <= 64) row.b = e.b;
        if (typeof e.x === 'string' && e.x.length <= 40) row.x = e.x;
        if (Number.isFinite(e.s)) row.s = Math.max(0, Math.min(86400, Math.round(e.s)));
        return [JSON.stringify(row)];
      });
      if (!rows.length) return;
      const file = path.join(dir(), 'usage.jsonl');
      try {
        if (fs.statSync(file).size > 3_000_000) fs.renameSync(file, path.join(dir(), 'usage.1.jsonl'));
      } catch {
        /* журнала ещё нет */
      }
      fs.appendFileSync(file, rows.join('\n') + '\n');
    } catch {
      /* журнал не должен мешать работе */
    }
  };

  // Голосовой ввод: в журнал — только сам факт, способ и длительность, без текста
  const voice = createVoice((seconds, how) => usage([{ e: 'voice', x: how, s: seconds }]));
  /** Звук из браузера приходит телом запроса как есть — не JSON. */
  const readAudio = (req: IncomingMessage) =>
    new Promise<Buffer>((resolve, reject) => {
      const parts: Buffer[] = [];
      let size = 0;
      req.on('data', (c: Buffer) => {
        size += c.length;
        if (size > 40_000_000) {
          reject(new Error('запись слишком длинная'));
          req.destroy();
        } else parts.push(c);
      });
      req.on('end', () => resolve(Buffer.concat(parts)));
      req.on('error', reject);
    });

  const act = (a: any) => {
    // то, что программа и так знает о действии, записывается здесь: ответ кнопкой или своим текстом, «Принять», смена статуса
    if (a?.type === 'visit') usage([{ e: 'visit' }]);
    else if (a?.type === 'archive') usage([{ e: 'accept', b: a.id }]);
    else if (a?.type === 'seenVersion') usage([{ e: 'whatsnew', x: String(a.version) }]);
    else if (a?.type === 'status') usage([{ e: 'status', b: a.id, x: String(a.status) }]);
    else if (a?.type === 'wish') usage([{ e: 'wish' }]);
    else if (a?.type === 'comment' && typeof a.bubbleId === 'string') {
      let how = '';
      if (a.answerTo) {
        let rep: any = null;
        try {
          rep = JSON.parse(fs.readFileSync(path.join(dir(), 'reports', `${a.bubbleId}.json`), 'utf8'));
        } catch {
          /* отчёта нет — значит, ответ своим текстом */
        }
        const q = (rep?.blocks ?? []).flatMap((b: any) => (b?.type === 'needs' ? (b.items ?? []) : [])).find((x: any) => x?.id === a.answerTo);
        how = (q?.options ?? []).includes(String(a.text ?? '').trim()) ? 'button' : 'text';
      }
      usage([{ e: a.answerTo ? 'answer' : 'comment', b: a.bubbleId, ...(how ? { x: how } : {}) }]);
    }
    const readJson = readStrict; // внутри действий читаем только строго
    const now = new Date().toISOString();
    const graphFile = path.join(dir(), 'graph.json');
    const remember = (kind: string, title: string, undo: () => void, id?: string) => {
      undoStack.push({ kind, title, undo, ...(id ? { id } : {}) });
      if (undoStack.length > 30) undoStack.shift();
    };
    /** Поправить один пузырь в свежем графе: файл читается заново, чужие правки не теряются. */
    const fix = (id: string, fn: (b: any, g: any) => void) => {
      const g = readJson<any>(graphFile, null);
      const b = g?.bubbles.find((x: any) => x.id === id);
      if (!b) throw new Error('пузыря уже нет — отменить нельзя');
      fn(b, g);
      b.updatedAt = g.updatedAt = new Date().toISOString();
      writeJson(graphFile, g);
    };
    /** Пузырь или группу переносят руками — заодно запоминаются места всех групп, чтобы граф не перекладывался рывком. */
    const placeTopics = (g: any, pos: any) => {
      const before = new Map<string, any>();
      if (!pos || typeof pos !== 'object') return before;
      for (const t of g.topics ?? []) {
        const p = pos[t.id];
        if (!p || !Number.isFinite(Number(p.x)) || !Number.isFinite(Number(p.y))) continue;
        before.set(t.id, t.pos);
        t.pos = { x: Math.round(Number(p.x)), y: Math.round(Number(p.y)) };
      }
      return before;
    };
    const unplaceTopics = (g: any, before: Map<string, any>) => {
      for (const t of g?.topics ?? []) {
        if (!before.has(t.id)) continue;
        const was = before.get(t.id);
        if (was) t.pos = was;
        else delete t.pos;
      }
    };
    const titleOf = (id: string) => String(readJson<any>(graphFile, null)?.bubbles.find((x: any) => x.id === id)?.title ?? id);
    /**
     * Шаги цели (решение 257) — та же мера, что stepsOf в интерфейсе и goalSteps у Claude: все, кроме отменённых и
     * отложенных в Копилку; готовый шаг, принятый отдельно, остаётся в счёте.
     */
    const stepsIn = (g: any, id: string) => (g?.bubbles ?? []).filter((x: any) => x.goal === id && x.status !== 'idea' && !(x.archived && x.status !== 'done'));
    const openIn = (g: any, id: string) => stepsIn(g, id).filter((x: any) => x.status !== 'done');
    const stepsLeft = (g: any, id: string) => {
      const all = stepsIn(g, id);
      const open = all.filter((x: any) => x.status !== 'done');
      return open.length ? `Сначала шаги цели: готово ${all.length - open.length} из ${all.length}` : '';
    };
    /** Шаг сменился с экрана: шагов не осталось — автопилот гаснет сам, как у Claude (autopilotAfterStep). */
    const afterStep = (g: any, goalId: string | undefined) => {
      const goal = goalId ? g.bubbles.find((x: any) => x.id === goalId) : null;
      if (!goal?.autopilot?.on || openIn(g, goal.id).length) return;
      goal.autopilot.on = false;
      goal.autopilot.finished = now;
    };
    /** Автопилот цели (решение 239): включить — цель «в работе», шаги встают в очередь; пауза — цель «новая», шаги ждут. */
    // слова, которые сервер сам пишет в историю и данные, — на языке экрана
    const T = (ru: string, en: string) => (readJson<any>(path.join(dir(), 'settings.json'), {})?.content === 'en' ? en : ru);
    const setAutopilot = (id: string, on: boolean, note: string) => {
      const g = readJson<any>(graphFile, null);
      const b = g?.bubbles?.find((x: any) => x.id === id);
      if (!b || !stepsIn(g, id).length) throw new Error('у этого пузыря нет шагов цели');
      if (on && !openIn(g, id).length) throw new Error('все шаги цели уже готовы — запускать нечего');
      b.autopilot = { ...(b.autopilot ?? {}), on };
      if (on) {
        b.autopilot.ran = 0;
        b.autopilot.at = now;
        delete b.autopilot.finished;
      }
      const to = on ? 'working' : 'new';
      b.history = b.history ?? [];
      if (b.status !== to) {
        // пауза — «не трогай», а не «возьмись» (пузырь logic-audit): сторож её не будит, сама она не берётся
        b.history.push({ at: now, type: 'status', from: b.status, to, by: 'user', note, ...(on ? {} : { stop: true }) });
        b.status = to;
        delete b.needs;
      }
      if (on) delete b.stopped;
      else b.stopped = { at: now, why: note };
      b.updatedAt = g.updatedAt = now;
      writeJson(graphFile, g);
    };
    const withBubble = (fn: (b: any, g: any) => void) => {
      const g = readJson<any>(graphFile, null);
      if (!g) throw new Error('graph.json не найден');
      const b = g.bubbles.find((x: any) => x.id === a.id);
      if (!b) throw new Error(`пузырь ${a.id} не найден`);
      fn(b, g);
      b.updatedAt = now;
      g.updatedAt = now;
      writeJson(graphFile, g);
    };
    /**
     * «Принять» одну задачу — одно и то же для кнопки у пузыря (archive) и для всей группы разом (acceptGroup, пузырь group-accept):
     * пузырь уходит на Изнанку с той же записью в истории, ничего больше не ждёт и не держит фокус дня, шаги цели уходят с ней.
     * Возвращает то, что нужно вернуть при отмене.
     */
    type Accepted = { needs?: string; focus: any; pilot: any };
    const acceptOne = (g: any, b: any, reason?: string): Accepted => {
      if (b.status === 'done') {
        const left = stepsLeft(g, b.id);
        if (left) throw new Error(left);
      }
      const saved: Accepted = { needs: b.needs, focus: null, pilot: null };
      b.archived = { at: now, by: 'user', ...(reason ? { reason } : {}), ...(b.pinned ? { widget: true } : {}) };
      b.history = b.history ?? [];
      b.history.push({ at: now, type: 'archived', by: 'user' });
      // как в команде archive: убранный пузырь ничего не ждёт и не держит на себе фокус дня
      delete b.needs;
      if (g.focus?.id === b.id) {
        saved.focus = g.focus;
        g.focus = null;
      }
      if (b.autopilot?.on) {
        saved.pilot = { ...b.autopilot };
        b.autopilot.on = false;
      }
      const why = b.status === 'done' ? T('принята цель', 'goal accepted') : T('убрана цель', 'goal removed');
      for (const st of g.bubbles.filter((x: any) => x.goal === b.id && !x.archived)) {
        st.archived = { at: now, by: 'user', reason: why };
        (st.history ??= []).push({ at: now, type: 'archived', by: 'user', note: why });
      }
      afterStep(g, b.goal);
      return saved;
    };
    /** Отмена «Принять»: только своё — если пузырь с тех пор вернули и убрали заново (например, Claude — с причиной), это уже не наше действие. */
    const unacceptOne = (g: any, b: any, saved: Accepted) => {
      if (!b.archived || b.archived.at !== now || b.archived.by !== 'user') throw new Error('с пузырём с тех пор что-то сделали — отменить нельзя');
      delete b.archived;
      b.history = (b.history ?? []).filter((e: any) => !(e.at === now && e.type === 'archived'));
      if (saved.needs) b.needs = saved.needs;
      if (saved.focus && !g.focus) g.focus = saved.focus;
      if (saved.pilot) b.autopilot = saved.pilot;
      // шаги, ушедшие вместе с целью, возвращаются вместе с ней
      for (const st of g.bubbles.filter((x: any) => x.goal === b.id && x.archived?.at === now)) {
        delete st.archived;
        st.history = (st.history ?? []).filter((e: any) => !(e.at === now && e.type === 'archived'));
      }
    };
    /**
     * Группы становятся темами (решение 209). Пока тем нет, пузыри собраны по виду работы, и руками группы не двигаются.
     * Первый перенос руками превращает каждую группу, в которой есть хоть один пузырь (на графе, в Копилке или на Изнанке),
     * в тему с тем же id, названием и цветом; каждому пузырю ставится тема его группы. Id тот же — поэтому на экране ничего
     * не перескакивает. Недели Изнанки — не группы, их не трогаем. Пузырь с неизвестным видом работы остаётся без темы.
     * Возвращает отмену или null, если темы уже есть.
     */
    const adoptGroups = (): (() => void) | null => {
      const g = readJson<any>(graphFile, null);
      if (!g || g.topics?.length || !Array.isArray(g.categories)) return null;
      const archFile = path.join(dir(), 'archive.json');
      const arch = readJson<any>(archFile, null);
      const archived: any[] = Array.isArray(arch?.bubbles) ? arch.bubbles : [];
      const used = new Set([...g.bubbles, ...archived].map((b: any) => b.category));
      const topics = g.categories
        .filter((c: any) => c && typeof c.id === 'string' && used.has(c.id))
        .map((c: any) => ({ id: c.id, title: String(c.title ?? c.id), ...(c.titleEn ? { titleEn: String(c.titleEn) } : {}), hue: cleanHue(Number.isFinite(+c.hue) ? +c.hue : 265) }));
      if (!topics.length) return null;
      const ids = new Set<string>(topics.map((t: any) => t.id));
      const had = g.topics; // пустой список или ничего
      const prev = new Map<string, string | undefined>();
      const give = (list: any[]) => {
        let n = 0;
        for (const b of list) {
          if (!ids.has(b.category)) continue;
          prev.set(b.id, b.topic);
          b.topic = b.category;
          n++;
        }
        return n;
      };
      g.topics = topics;
      give(g.bubbles);
      g.updatedAt = now;
      writeJson(graphFile, g);
      if (give(archived)) writeJson(archFile, arch);
      return () => {
        const undoIn = (list: any[]) => {
          let n = 0;
          for (const b of list) {
            // пузырь, который потом унесли в новую группу, там и остаётся; из превращённых групп — тема снимается
            if (!ids.has(b.topic)) continue;
            const was = prev.get(b.id);
            if (was) b.topic = was;
            else delete b.topic;
            n++;
          }
          return n;
        };
        const g2 = readJson<any>(graphFile, null);
        if (!g2) throw new Error('graph.json не найден — отменить нельзя');
        // темы, заведённые потом не этим переносом (Claude мог добавить свою), остаются
        g2.topics = (g2.topics ?? []).filter((t: any) => !ids.has(t.id));
        if (!g2.topics.length) {
          if (had) g2.topics = had;
          else delete g2.topics;
        }
        undoIn(g2.bubbles);
        g2.updatedAt = new Date().toISOString();
        writeJson(graphFile, g2);
        const a2 = readJson<any>(archFile, null);
        if (Array.isArray(a2?.bubbles) && undoIn(a2.bubbles)) writeJson(archFile, a2);
      };
    };
    // Перенос руками в экране без тем: сначала группы становятся темами, затем само действие — одной записью для человека
    // и одной отменой: ⌘Z возвращает и пузыри, и группы как были.
    if (a?.adopt && ['topic', 'topicNew', 'topicMerge', 'topicPlace'].includes(a.type)) {
      const unadopt = adoptGroups();
      if (unadopt) {
        const top = undoStack[undoStack.length - 1];
        let r: any;
        try {
          r = act({ ...a, adopt: false });
        } catch (e) {
          unadopt();
          throw e;
        }
        const mine = undoStack[undoStack.length - 1];
        if (mine && mine !== top) {
          const undo = mine.undo;
          mine.undo = () => {
            undo();
            unadopt();
          };
        }
        return r;
      }
    }

    switch (a.type) {
      case 'comment': {
        const text = hideSecrets(String(a.text ?? '').trim());
        if (typeof a.bubbleId !== 'string' || !readJson<any>(graphFile, null)?.bubbles?.some((b: any) => b.id === a.bubbleId)) throw new Error('комментарий к несуществующему пузырю');
        // файлы — только уже загруженные в папку медиа этого пузыря (их кладёт /api/upload)
        const files: string[] = [];
        if (a.files != null) {
          if (!Array.isArray(a.files) || a.files.length > 10) throw new Error('файлов к комментарию — не больше десяти');
          for (const f of a.files) {
            const rel = String(f ?? '');
            const base = path.join(dir(), 'media');
            const abs = path.resolve(base, rel);
            if (!rel.startsWith(`${a.bubbleId}/`) || rel.split('/').length !== 2 || !abs.startsWith(base + path.sep) || !fs.existsSync(abs) || !fs.statSync(abs).isFile()) throw new Error(`файла ${rel} нет в папке этого пузыря`);
            if (!files.includes(rel)) files.push(rel);
          }
        }
        if (!text && !files.length) throw new Error('пустой комментарий');
        // слова из отчёта, про которые спросили (выделил и нажал «Спросить»): без переносов, не длиннее 600 знаков
        const quote = hideSecrets(String(a.quote ?? '').replace(/\s+/g, ' ').trim()).slice(0, 600);
        const file = path.join(dir(), 'comments.json');
        const list = readJson<any[]>(file, []);
        // Написал своими словами, а слова начинаются с варианта открытого вопроса («переделать. ещё 2 итерации» при «Беру /
        // Переделать»): это и есть ответ. Раньше такие слова ложились простым комментарием, вопрос висел, Claude ставил ему
        // keep, и человек видел, что его действие проигнорировали (проект с роликами, 19.12.2026).
        const optionHit = !a.answerTo && text ? answerByOption(String(a.bubbleId), text, list) : null;
        const c = {
          id: uid('c'),
          bubbleId: String(a.bubbleId),
          ...(a.blockId ? { blockId: String(a.blockId) } : {}),
          ...(a.answerTo ? { answerTo: String(a.answerTo) } : optionHit ? { answerTo: optionHit } : {}),
          // пришло кнопкой «Взять» из сценки в отчёте: Claude видит, что это не набранные слова (обзор 30.11)
          ...(a.via === 'play' ? { via: 'play' } : {}),
          author: 'user',
          text,
          ...(quote ? { quote } : {}),
          ...(files.length ? { files } : {}),
          at: now,
          read: false,
        };
        list.push(c);
        writeJson(file, list);
        // Ответ на вопрос автопилота исполняется сразу: «Запустить» / «Продолжить» — шаги пошли, «Пауза» — стоят
        if (typeof a.answerTo === 'string' && a.answerTo.startsWith('q-ap-')) {
          if (/^(Запустить|Продолжить|Start|Continue)$/i.test(text)) setAutopilot(String(a.bubbleId), true, T('Автопилот запущен', 'Autopilot started'));
          else if (/^(Пауза|Pause)$/i.test(text)) setAutopilot(String(a.bubbleId), false, T('Автопилот на паузе', 'Autopilot paused'));
        }
        // «Одобрить» план кнопкой: итог «план из N шагов — начну, когда одобришь» больше не правда — меняется сразу, а не когда
        // Claude сменит статус (то же делает freshPlanTldr в screen.mjs; logic-audit-4). Свой итог (--tldr) не трогаем.
        let planWas: string | null = null;
        if (typeof a.answerTo === 'string' && a.answerTo.startsWith('q-plan-') && /^(Одобрить|Approve)$/i.test(text)) {
          const rf = path.join(dir(), 'reports', `${a.bubbleId}.json`);
          const r = readJson<any>(rf, null);
          if (r && /^(план из \d+ шагов — начну, когда одобришь\.|a plan of \d+ steps — I will start once you approve\.)$/.test(String(r.tldr ?? '').trim())) {
            const n = (r.blocks ?? []).find((x: any) => x?.type === 'timeline' && /^(План|Plan)$/.test(x.title ?? ''))?.items?.length ?? 0;
            planWas = r.tldr;
            r.tldr = n ? T(`план из ${n} шагов одобрен — иду по шагам.`, `the plan of ${n} steps is approved — working through the steps.`) : T('план одобрен — иду по шагам.', 'the plan is approved — working through the steps.');
            r.updatedAt = now;
            (r.log ??= []).push({ at: now, what: T('План одобрен', 'The plan is approved'), changed: [] });
            writeJson(rf, r);
          }
        }
        // Написал своими словами в пузыре с Изнанки — разговор открыт заново: пузырь возвращается на граф.
        // Статус не трогаем: с непрочитанным сообщением он и так показывает «Ты ответил», а после ответа Claude — свой прежний.
        let back: any = null;
        if (!a.answerTo) {
          const g = readJson<any>(graphFile, null);
          const b = g?.bubbles?.find((x: any) => x.id === a.bubbleId);
          if (b?.archived) {
            back = b.archived;
            delete b.archived;
            b.history = b.history ?? [];
            b.history.push({ at: now, type: 'restored', by: 'user', note: T('Ты написал в пузыре', 'You wrote in the bubble') });
            b.updatedAt = now;
            g.updatedAt = now;
            writeJson(graphFile, g);
          }
        }
        remember('comment', (text || files.map((f) => f.split('/').pop()).join(', ')).slice(0, 60), () => {
          const cur = readJson<any[]>(file, []);
          const mine = cur.find((x) => x.id === c.id);
          if (!mine) return;
          if (mine.read) throw new Error('Claude уже прочитал этот комментарий — отменить нельзя. Напиши, что передумал.');
          writeJson(file, cur.filter((x) => x.id !== c.id));
          // «Одобрить» отменено — итог плана снова «начну, когда одобришь», если с отчётом с тех пор ничего не делали
          if (planWas) {
            const rf = path.join(dir(), 'reports', `${c.bubbleId}.json`);
            const r = readJson<any>(rf, null);
            if (r && r.updatedAt === now) {
              r.tldr = planWas;
              if (r.log?.at(-1)?.at === now) r.log.pop();
              writeJson(rf, r);
            }
          }
          // сообщение отменено — пузырь, который оно вернуло, уходит обратно, если с ним больше ничего не делали
          if (back) {
            const g = readJson<any>(graphFile, null);
            const b = g?.bubbles?.find((x: any) => x.id === c.bubbleId);
            const last = (b?.history ?? []).at(-1);
            if (b && !b.archived && last?.at === now && last.type === 'restored') {
              b.archived = back;
              b.history.pop();
              writeJson(graphFile, g);
            }
          }
        });
        return c;
      }
      case 'undo': {
        // С id — отменить последнее действие именно с этим пузырём, даже если после него были другие
        // (разбор Копилки: карточку возвращают из корзины не по порядку). Без id — просто последнее.
        let at = undoStack.length - 1;
        if (typeof a.id === 'string') {
          at = undoStack.map((x) => x.id).lastIndexOf(a.id);
          if (at >= 0 && typeof a.kind === 'string' && undoStack[at].kind !== a.kind) at = -1;
        }
        const last = at >= 0 ? undoStack.splice(at, 1)[0] : undefined;
        if (!last) return { kind: null };
        try {
          last.undo();
        } catch (e) {
          return { kind: last.kind, title: last.title, failed: (e as Error).message };
        }
        return { kind: last.kind, title: last.title };
      }
      case 'say': {
        // Новая просьба, сказанная прямо на экране. Ложится во «Входящие» так же, как сообщение из чата.
        const text = hideSecrets(String(a.text ?? '').trim());
        // файлы, прикреплённые скрепкой в строке: только из media/inbox этого экрана (их кладёт /api/upload?bubble=inbox)
        const files: string[] = Array.isArray(a.files) ? a.files.map(String).slice(0, 20) : [];
        const mbase = path.join(dir(), 'media');
        for (const rel of files) {
          const abs = path.resolve(mbase, rel);
          if (!rel.startsWith('inbox/') || rel.split('/').length !== 2 || !abs.startsWith(mbase + path.sep) || !fs.existsSync(abs) || !fs.statSync(abs).isFile()) throw new Error(`файла ${rel} нет среди прикреплённых`);
        }
        if (text.length < 3 && !(files.length && text.length)) throw new Error('пустая просьба');
        const mdir = path.join(dir(), 'messages');
        fs.mkdirSync(mdir, { recursive: true });
        const n = nextMessageNumber(dir());
        const m: any = { id: `m-${String(n).padStart(3, '0')}`, at: now, source: 'text', via: 'screen', text, auto: true, fragments: [] };
        if (files.length) m.attachments = files.map((rel) => ({ kind: /\.(png|jpe?g|webp|gif|svg|avif)$/i.test(rel) ? 'image' : 'file', note: rel.split('/').pop(), src: rel }));
        writeJson(path.join(mdir, `${m.id}.json`), m);
        remember('say', text.slice(0, 60), () => {
          const f = path.join(mdir, `${m.id}.json`);
          const cur = readJson<any>(f, null);
          if (!cur) return;
          if ((cur.fragments ?? []).length || cur.noBubble) throw new Error('Claude уже разобрал эту просьбу — отменить нельзя. Напиши, что передумал.');
          fs.rmSync(f);
        }, m.id);
        return m;
      }
      case 'wish': {
        // Пожелание разработчику — кнопкой в верхней панели. Где программу делают (рабочая папка Экрана) — сразу во «Входящие»,
        // как замечание из чата. В подключённом проекте и в копии из архива — копится рядом с данными (wishes.jsonl)
        // и уходит разработчику одной записью при обновлении (screen update --all).
        const text = hideSecrets(String(a.text ?? '').replace(/\r\n?/g, '\n').trim());
        if (text.length < 2) throw new Error('пустое пожелание');
        if (text.length > 4000) throw new Error('пожелание длиннее 4000 знаков');
        if (devHome()) {
          const mdir = path.join(dir(), 'messages');
          fs.mkdirSync(mdir, { recursive: true });
          const n = nextMessageNumber(dir());
          const m = { id: `m-${String(n).padStart(3, '0')}`, at: now, source: 'text', via: 'screen', wish: 'button', text: `${WISH_HEAD}${text}`, auto: true, fragments: [] };
          writeJson(path.join(mdir, `${m.id}.json`), m);
          remember('wish', text.slice(0, 60), () => {
            const f = path.join(mdir, `${m.id}.json`);
            const cur = readJson<any>(f, null);
            if (!cur) return;
            if ((cur.fragments ?? []).length || cur.noBubble) throw new Error('Claude уже разобрал это пожелание — отменить нельзя.');
            fs.rmSync(f);
          });
          return { where: 'inbox', id: m.id };
        }
        const file = path.join(dir(), 'wishes.jsonl');
        const w = { id: uid('w'), at: now, via: 'button', text };
        fs.appendFileSync(file, JSON.stringify(w) + '\n');
        remember('wish', text.slice(0, 60), () => {
          let rows: string[] = [];
          try {
            rows = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
          } catch {
            throw new Error('пожелание уже ушло разработчику — отменить нельзя.');
          }
          const left = rows.filter((l) => !l.includes(`"id":"${w.id}"`));
          if (left.length === rows.length) throw new Error('пожелание уже ушло разработчику — отменить нельзя.');
          fs.writeFileSync(file, left.map((l) => l + '\n').join(''));
        });
        return { where: 'kept', id: w.id };
      }
      // одноразовая подсказка показана и закрыта — больше её не показываем
      case 'hint': {
        const id = String(a.id ?? '');
        if (!/^[a-z][a-z0-9-]{0,31}$/.test(id)) throw new Error('имя подсказки — латиницей');
        const file = path.join(dir(), 'state.json');
        const s = readJson<any>(file, {});
        s.hints = { ...(s.hints ?? {}), [id]: now };
        writeJson(file, s);
        return s;
      }
      case 'status': {
        if (!STATUSES.includes(a.status)) throw new Error('неизвестный статус');
        let from: string | null = null;
        // шаги, которые ушли или вернулись вместе с целью (решение 257): id → прежний статус — для отмены
        const moved = new Map<string, string>();
        let pilot: any = null;
        let needsWas: string | undefined;
        withBubble((b, g) => {
          if (b.status === a.status) return;
          if (a.status === 'done') {
            const left = stepsLeft(g, b.id);
            if (left) throw new Error(left);
          }
          from = b.status;
          b.history = b.history ?? [];
          b.history.push({ at: now, type: 'status', from: b.status, to: a.status, by: 'user', ...(a.note ? { note: a.note } : {}) });
          b.status = a.status;
          // человек сам сменил статус — его прежний «стоп» больше не действует (пузырь logic-audit)
          delete b.stopped;
          if (a.status !== 'new') delete b.waitsFor;
          // Кнопка и команда делают одно и то же (обзор 30.11): пузырь больше не ждёт — строка «что нужно от тебя» снимается
          if (a.status !== 'waiting' && a.status !== 'blocked' && b.needs) {
            needsWas = b.needs;
            delete b.needs;
          }
          // цель отложили в Копилку — её незакрытые шаги туда же, автопилот гаснет; взяли цель из Копилки — шаги возвращаются
          const kids = g.bubbles.filter((x: any) => x.goal === b.id && !x.archived);
          if (kids.length && a.status === 'idea') {
            if (b.autopilot) {
              pilot = { ...b.autopilot };
              b.autopilot.on = false;
            }
            for (const st of kids.filter((x: any) => x.status !== 'done' && x.status !== 'idea')) {
              moved.set(st.id, st.status);
              (st.history ??= []).push({ at: now, type: 'status', from: st.status, to: 'idea', by: 'user', note: T('отложена цель', 'goal parked') });
              st.status = 'idea';
            }
          } else if (kids.length && from === 'idea') {
            for (const st of kids.filter((x: any) => x.status === 'idea' && ['отложена цель', 'goal parked'].includes((x.history ?? []).at(-1)?.note))) {
              moved.set(st.id, 'idea');
              (st.history ??= []).push({ at: now, type: 'status', from: 'idea', to: 'new', by: 'user', note: T('цель снова в работе', 'goal is active again') });
              st.status = 'new';
            }
          }
          afterStep(g, b.goal);
        });
        if (from)
          remember('status', titleOf(a.id), () =>
            fix(a.id, (b, g) => {
              if (b.status !== a.status) throw new Error('статус с тех пор уже сменился — отменить нельзя');
              b.history = (b.history ?? []).filter((e: any) => !(e.at === now && e.type === 'status' && e.by === 'user'));
              b.status = from;
              if (needsWas) b.needs = needsWas;
              if (pilot) b.autopilot = pilot;
              for (const [sid, was] of moved) {
                const st = g.bubbles.find((x: any) => x.id === sid);
                if (!st) continue;
                st.history = (st.history ?? []).filter((e: any) => !(e.at === now && e.type === 'status' && e.by === 'user'));
                st.status = was;
              }
            }),
            a.id,
          );
        return { ok: true };
      }
      case 'archive': {
        // цель с шагами (решение 255): пока шаги не готовы, цель не принять — иначе шаги остаются сиротами;
        // приняли цель — её готовые шаги уходят на Изнанку вместе с ней
        // Принять (готовую) цель можно, только когда готовы шаги. Убрать незаконченную цель (отмена) можно всегда — шаги уходят с ней.
        let saved: Accepted | null = null;
        withBubble((b, g) => {
          saved = acceptOne(g, b, a.reason);
        });
        remember('archive', titleOf(a.id), () => fix(a.id, (b, g) => unacceptOne(g, b, saved!)), a.id);
        return { ok: true };
      }
      case 'acceptGroup': {
        // «Принять готовые» у группы на графе (пузырь group-accept, просьба друга: «приходится каждую тыкать»):
        // каждая задача принимается тем же acceptOne, что и кнопкой у пузыря, — история и счёт те же. Экран присылает,
        // что показал человеку; здесь каждая проверяется заново: принимается только готовая, с отчётом, не шаг живой цели
        // и не цель с незаконченными шагами. «В работе», «ждёт», без отчёта — остаются на месте.
        const ids: string[] = Array.isArray(a.ids) ? [...new Set<string>(a.ids.map((x: unknown) => String(x)))].slice(0, 500) : [];
        if (!ids.length) throw new Error('нечего принимать');
        const g = readJson<any>(graphFile, null);
        if (!g) throw new Error('graph.json не найден');
        const done: { id: string; saved: Accepted }[] = [];
        const skipped: { id: string; why: string }[] = [];
        for (const id of ids) {
          const b = g.bubbles.find((x: any) => x.id === id);
          const goal = b?.goal ? g.bubbles.find((x: any) => x.id === b.goal) : null;
          // шаг, чья цель в этом же наборе, уходит вместе с ней (как у кнопки «Принять всё» у цели)
          if (goal && !goal.archived && ids.includes(goal.id) && goal.status === 'done') continue;
          const why = !b
            ? 'нет такой задачи'
            : b.archived
              ? 'уже на Изнанке'
              : b.status !== 'done'
                ? `не готова (${b.status})`
                : !fs.existsSync(path.join(dir(), 'reports', `${id}.json`))
                  ? 'нет отчёта'
                  : goal && !goal.archived
                    ? 'шаг цели — примется вместе с целью'
                    : stepsLeft(g, id);
          if (why) {
            skipped.push({ id, why });
            continue;
          }
          done.push({ id, saved: acceptOne(g, b) });
          b.updatedAt = now;
        }
        if (!done.length) throw new Error(`нечего принимать: ${skipped.map((x) => `${x.id} — ${x.why}`).join('; ')}`);
        g.updatedAt = now;
        writeJson(graphFile, g);
        usage(done.map((x) => ({ e: 'accept', b: x.id })));
        remember('acceptGroup', String(done.length), () => {
          const cur = readJson<any>(graphFile, null);
          if (!cur) throw new Error('graph.json не найден');
          let back = 0;
          for (const { id, saved } of done) {
            const b = cur.bubbles.find((x: any) => x.id === id);
            try {
              if (b) unacceptOne(cur, b, saved);
              if (b) b.updatedAt = new Date().toISOString();
              if (b) back++;
            } catch {
              /* с этим пузырём с тех пор что-то сделали — его не трогаем, остальные возвращаем */
            }
          }
          if (!back) throw new Error('с задачами с тех пор что-то сделали — отменить нельзя');
          cur.updatedAt = new Date().toISOString();
          writeJson(graphFile, cur);
        });
        return { count: done.length, ids: done.map((x) => x.id), skipped };
      }
      case 'restore': {
        // пузырь мог быть сжат в archive.json — тогда сначала возвращаем его в граф
        const archFile = path.join(dir(), 'archive.json');
        const arch = readJson<any>(archFile, { version: 1, bubbles: [] });
        const idx = arch.bubbles.findIndex((x: any) => x.id === a.id);
        if (idx >= 0) {
          const g0 = readJson<any>(graphFile, null);
          if (!g0) throw new Error('graph.json не найден');
          const [moved] = arch.bubbles.splice(idx, 1);
          delete moved.compacted;
          if (!g0.bubbles.some((x: any) => x.id === moved.id)) g0.bubbles.push(moved);
          writeJson(graphFile, g0);
          writeJson(archFile, arch);
        }
        let was: any = null;
        let wasStatus = '';
        const back: { id: string; arch: any }[] = [];
        withBubble((b, g) => {
          was = b.archived ?? null;
          wasStatus = b.status;
          delete b.archived;
          // цель вернули с Изнанки — шаги, ушедшие вместе с ней, возвращаются тоже (решение 257)
          if (was)
            for (const st of g.bubbles.filter((x: any) => x.goal === b.id && x.archived?.at === was.at && /цель$/.test(x.archived?.reason ?? ''))) {
              back.push({ id: st.id, arch: st.archived });
              delete st.archived;
              (st.history ??= []).push({ at: now, type: 'restored', by: 'user', note: T('вернули цель', 'goal restored') });
            }
          b.history = b.history ?? [];
          b.history.push({ at: now, type: 'restored', by: 'user' });
          // Кнопка и команда restore делают одно и то же (пузырь logic-audit). Готовая возвращается готовой: «Вернуть» — «покажи
          // снова», а не «делай заново» (раньше вставала «в работе», и Claude будили «просит взяться»); доделать — «Доделать».
          // «Ждёт тебя», а чего — не записано: подпись из открытого вопроса, нет вопроса — в очередь, как у команды
          if ((b.status === 'waiting' || b.status === 'blocked') && !b.needs) {
            const rep = readJson<any>(path.join(dir(), 'reports', `${b.id}.json`), null);
            const cm = readJson<any>(path.join(dir(), 'comments.json'), { comments: [] });
            const q0 = b.status === 'waiting' ? openQsOf(rep ?? undefined, Array.isArray(cm) ? cm : cm.comments ?? [], b.id).open.find((q: any) => !(rep?.blocks ?? []).some((x: any) => x.type === 'needs' && x.items.some((i: any) => i.id === q.id && i.later))) : null;
            if (q0) b.needs = q0.question;
            else {
              b.history.push({ at: now, type: 'status', from: b.status, to: 'new', by: 'screen', note: T('вернулся с Изнанки, а чего ждать от тебя — не записано: в очередь', 'back from the archive, but what it waits for is not written: to the queue') });
              b.status = 'new';
              delete b.noButtons;
            }
          }
        });
        remember('restore', titleOf(a.id), () =>
          fix(a.id, (b, g) => {
            for (const x of back) {
              const st = g.bubbles.find((y: any) => y.id === x.id);
              if (!st || st.archived) continue;
              st.archived = x.arch;
              st.history = (st.history ?? []).filter((e: any) => !(e.at === now && e.type === 'restored'));
            }
            // Claude мог уже взяться: сменить статус, задать вопрос. Тогда возвращать на Изнанку нельзя — его работа уедет туда молча.
            const last = (b.history ?? []).at(-1);
            if (b.archived || !last || last.at !== now || last.by !== 'user') throw new Error('с пузырём с тех пор что-то сделали — отменить нельзя');
            if (was) b.archived = was;
            b.status = wasStatus;
            b.history = (b.history ?? []).filter((e: any) => !(e.at === now && e.by === 'user'));
          }),
        );
        return { ok: true };
      }
      case 'guess': {
        // Пользователь подтверждает или отвергает догадку Claude. «Нет» оставляет метку спора и пишет комментарий:
        // он непрочитанный, поэтому Claude обязан перепривязать (хук конца хода не даст забыть).
        const ok = !!a.ok;
        const comments = path.join(dir(), 'comments.json');
        const say = (bubbleId: string, text: string) => {
          const list = readJson<any[]>(comments, []);
          list.push({ id: uid('c'), bubbleId, author: 'user', text, at: now, read: false });
          writeJson(comments, list);
        };
        if (a.kind === 'link') {
          const g = readJson<any>(graphFile, null);
          const l = g?.links?.find((x: any) => x.from === a.from && x.to === a.to);
          if (!l) throw new Error('связь не найдена');
          delete l.guess;
          if (ok) delete l.disputed;
          else l.disputed = true;
          g.updatedAt = now;
          writeJson(graphFile, g);
          if (!ok) say(String(a.from), `Связь с «${g.bubbles.find((b: any) => b.id === a.to)?.title ?? a.to}» неверная — убери или поправь.`);
          return { ok: true };
        }
        const file = path.join(dir(), 'messages', `${String(a.message).replace(/[^a-z0-9-]/gi, '')}.json`);
        const m = readJson<any>(file, null);
        if (!m) throw new Error('сообщение не найдено');
        const hit = (m.fragments ?? []).filter((f: any) => f.bubble === a.bubble && (f.guess || f.disputed));
        if (!hit.length) throw new Error('догадок по этому пузырю в сообщении нет');
        for (const f of hit) {
          delete f.guess;
          if (ok) delete f.disputed;
          else f.disputed = true;
        }
        writeJson(file, m);
        if (!ok) say(String(a.bubble), `Привязка неверная: «${String(hit[0].quote ?? hit[0].from ?? '').slice(0, 80)}» (сообщение ${m.id}) относится не сюда.`);
        return { ok: true };
      }
      case 'autopilot': {
        // Меню пузыря-цели: «Запустить автопилот» / «Пауза»
        const was = readJson<any>(graphFile, null)?.bubbles?.find((x: any) => x.id === a.id);
        const before = was ? { status: was.status, needs: was.needs, autopilot: was.autopilot ? { ...was.autopilot } : undefined } : null;
        setAutopilot(String(a.id), !!a.on, a.on ? T('Автопилот запущен', 'Autopilot started') : T('Автопилот на паузе', 'Autopilot paused'));
        // Отмена возвращает прежнее, только если с тех пор никто ничего не менял: иначе ⌘Z стирал правки Claude,
        // сделанные после твоего действия (обзор 30.11). Так же устроены отмены срока, напоминания, закрепления и группы ниже.
        const sig = (b: any) => JSON.stringify([b?.status, b?.needs ?? null, b?.autopilot ?? null]);
        const mine = sig(readJson<any>(graphFile, null)?.bubbles?.find((x: any) => x.id === a.id));
        remember('autopilot', titleOf(a.id), () =>
          fix(a.id, (b) => {
            if (!before) return;
            if (sig(b) !== mine) throw new Error('с тех пор это уже поменялось (тобой или Claude) — отменить нельзя');
            b.status = before.status;
            if (before.needs) b.needs = before.needs;
            b.autopilot = before.autopilot;
          }),
        );
        return { ok: true };
      }
      case 'due': {
        // Срок (решение 248): дата, к которой успеть; at: null — убрать
        const at = a.at == null ? null : new Date(String(a.at));
        if (at && Number.isNaN(+at)) throw new Error('не понял срок');
        let was: any;
        withBubble((b) => {
          was = b.due;
          if (at) b.due = at.toISOString();
          else delete b.due;
        });
        const dueMine = at ? at.toISOString() : null;
        remember('due', titleOf(a.id), () =>
          fix(a.id, (b) => {
            if ((b.due ?? null) !== dueMine) throw new Error('с тех пор это уже поменялось (тобой или Claude) — отменить нельзя');
            if (was) b.due = was;
            else delete b.due;
          }),
        );
        return { ok: true };
      }
      case 'remind': {
        // Напоминание на пузыре (решение 230): когда, кому (тебе или Claude), повтор. at: null — убрать.
        const at = a.at == null ? null : new Date(String(a.at));
        if (at && Number.isNaN(+at)) throw new Error('не понял время напоминания');
        const every = ['day', 'weekdays', 'week', 'month'].includes(a.every) ? a.every : undefined;
        let was: any;
        withBubble((b) => {
          was = b.remind ? { ...b.remind } : undefined;
          if (!at) delete b.remind;
          // news — вернуть раньше, если по пузырю будет новое (find-snooze); только для «мне»: Claude-напоминание пузырь не прячет
          else b.remind = { at: at.toISOString(), who: a.who === 'claude' ? 'claude' : 'me', ...(every ? { every } : {}), ...(a.note ? { note: String(a.note).slice(0, 200) } : {}), ...(a.who !== 'claude' && a.news ? { news: true } : {}), setAt: now };
        });
        const remindMine = JSON.stringify(readJson<any>(graphFile, null)?.bubbles?.find((x: any) => x.id === a.id)?.remind ?? null);
        remember('remind', titleOf(a.id), () =>
          fix(a.id, (b) => {
            if (JSON.stringify(b.remind ?? null) !== remindMine) throw new Error('с тех пор это уже поменялось (тобой или Claude) — отменить нельзя');
            if (was) b.remind = was;
            else delete b.remind;
          }),
        );
        return { ok: true };
      }
      case 'remindDone': {
        // Сработавшее напоминание: «Готово» — пузырь возвращается в прежний статус; snooze — отложить на новое время.
        const snooze = a.snooze ? new Date(String(a.snooze)) : null;
        if (snooze && (Number.isNaN(+snooze) || +snooze <= Date.now())) throw new Error('время уже прошло');
        withBubble((b) => {
          const r = b.reminded;
          if (r) {
            // пузырь возвращается туда, где был: ждал твоего ответа на вопрос — снова ждёт, а не становится «новой»,
            // которую Claude взял бы в работу без тебя (ночная проверка 27.11)
            b.status = r.before ?? 'new';
            if (r.needsBefore) b.needs = r.needsBefore;
            else if (b.status !== 'waiting' && b.status !== 'blocked') delete b.needs;
            delete b.reminded;
          }
          // отложил снова: «раньше, если новое» сохраняется, новое считается с этой минуты
          if (snooze) {
            const { newsFrom: _, ...rest } = b.remind ?? {};
            b.remind = { ...rest, at: snooze.toISOString(), who: 'me', note: r?.note || b.remind?.note || undefined, ...(b.remind?.news || r?.news ? { news: true } : {}), setAt: now };
          }
        });
        return { ok: true };
      }
      // «Разбить на части» (hold-split): пузырь начинает кипеть, Claude получает просьбу комментарием и будится сторожем
      case 'split': {
        withBubble((b) => {
          b.splitAsk = now;
        });
        // «Отменить» / ⌘Z снимает всё разом: пузырь перестаёт кипеть, просьба «разбей» уходит, если Claude её ещё не прочитал
        remember('split', titleOf(a.id), () => {
          fix(a.id, (b) => {
            delete b.splitAsk;
          });
          const file = path.join(dir(), 'comments.json');
          const list = readJson<any[]>(file, []);
          const k = list.map((c) => c.bubbleId === a.id && c.author === 'user' && !c.read && /^(Разбей эту задачу на части|Split this task into parts)/.test(c.text)).lastIndexOf(true);
          if (k >= 0) {
            list.splice(k, 1);
            writeJson(file, list);
          }
        });
        return { ok: true };
      }
      case 'unsplit': {
        // «Остановить деление» (пользователь, 01.12.2026: «как отменить, как остановить»): пузырь перестаёт кипеть.
        // Claude ещё не взялся — просьба «разбей» просто уходит; уже взялся — ему остаётся слово «стоп».
        withBubble((b) => {
          delete b.splitAsk;
        });
        const file = path.join(dir(), 'comments.json');
        const list = readJson<any[]>(file, []);
        const k = list.map((c) => c.bubbleId === a.id && c.author === 'user' && !c.read && /^(Разбей эту задачу на части|Split this task into part)/.test(c.text ?? '')).lastIndexOf(true);
        if (k >= 0) list.splice(k, 1);
        else list.push({ id: `c-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, bubbleId: a.id, author: 'user', text: T('Стоп: не разбивай эту задачу на части.', 'Stop: do not split this task into parts.'), at: new Date().toISOString(), read: false });
        writeJson(file, list);
        return { ok: true };
      }
      case 'pinMove': {
        // человек перетащил виджет: место хранится в самой задаче — оно переживает перезагрузку и видно с любой вкладки
        const at = a.at == null ? null : { x: Number(a.at?.x), y: Number(a.at?.y) };
        if (at && !(at.x >= 0 && at.x <= 1 && at.y >= 0 && at.y <= 1)) throw new Error('место виджета — доли экрана от 0 до 1');
        let was: { x: number; y: number } | null = null;
        withBubble((b) => {
          if (!b.pinned) throw new Error('эта задача не закреплена виджетом');
          was = b.pinAt ?? null;
          if (at) b.pinAt = { x: Math.round(at.x * 10000) / 10000, y: Math.round(at.y * 10000) / 10000 };
          else delete b.pinAt;
        });
        remember('pinMove', titleOf(a.id), () =>
          fix(a.id, (b) => {
            if (was) b.pinAt = was;
            else delete b.pinAt;
          }),
        );
        return { ok: true };
      }
      case 'pin': {
        let pinned = false;
        withBubble((b) => {
          pinned = !!b.pinned;
          if (a.pinned) b.pinned = true;
          else delete b.pinned;
          if (b.archived) {
            if (a.pinned) b.archived.widget = true;
            else delete b.archived.widget;
          }
        });
        remember('pin', titleOf(a.id), () =>
          fix(a.id, (b) => {
            if (!!b.pinned !== !!a.pinned) throw new Error('с тех пор это уже поменялось (тобой или Claude) — отменить нельзя');
            if (pinned) b.pinned = true;
            else delete b.pinned;
            if (b.archived) {
              if (pinned) b.archived.widget = true;
              else delete b.archived.widget;
            }
          }),
        );
        return { ok: true };
      }
      // Группы на графе пользователь ведёт сам: переносит пузырь в другую, переставляет их, даёт своё название и цвет.
      case 'topic': {
        const g0 = readJson<any>(graphFile, null);
        if (!g0?.topics?.length) throw new Error('в проекте нет тем');
        if (typeof a.topic !== 'string' || !g0.topics.some((t: any) => t.id === a.topic)) throw new Error('такой группы нет');
        let prev: string | undefined;
        let placed = new Map<string, any>();
        withBubble((b, g) => {
          prev = b.topic;
          b.topic = a.topic;
          placed = placeTopics(g, a.pos);
        });
        remember('topic', titleOf(a.id), () =>
          fix(a.id, (b, g) => {
            if (b.topic !== a.topic) throw new Error('с тех пор это уже поменялось (тобой или Claude) — отменить нельзя');
            if (prev) b.topic = prev;
            else delete b.topic;
            unplaceTopics(g, placed);
          }),
        );
        return { ok: true };
      }
      // Группы по виду работы становятся темами — само по себе (обычно это делает первый перенос руками, флаг adopt).
      case 'topicAdopt': {
        const unadopt = adoptGroups();
        if (!unadopt) throw new Error('темы в проекте уже есть');
        remember('topicAdopt', '', unadopt);
        return { ok: true, topics: (readJson<any>(graphFile, null)?.topics ?? []).length };
      }
      // «Вынести в отдельную группу»: пузырь уходит в свою новую группу. Цвет — первый свободный, без жёлтого.
      case 'topicNew': {
        const g = readJson<any>(graphFile, null);
        if (!g?.topics?.length) throw new Error('в проекте нет тем');
        const b = g.bubbles.find((x: any) => x.id === a.id);
        if (!b) throw new Error(`пузырь ${a.id} не найден`);
        const used = new Set(g.topics.map((t: any) => t.hue));
        const hues = [25, 220, 295, 85, 175, 335, 260, 140, 55, 120]; // набор «В», соседние подряд — далеко по кругу
        const hue = hues.find((h) => !used.has(h)) ?? hues[g.topics.length % hues.length];
        let n = 1;
        while (g.topics.some((t: any) => t.title === (n === 1 ? 'Новая группа' : `Новая группа ${n}`))) n++;
        const topic: any = { id: `t-${Date.now().toString(36)}`, title: n === 1 ? 'Новая группа' : `Новая группа ${n}`, hue };
        // пузырь вынесли, отпустив за краем группы: новая группа встаёт там, где его отпустили, а не где-то по кругу
        if (a.at && Number.isFinite(Number(a.at.x)) && Number.isFinite(Number(a.at.y))) topic.pos = { x: Math.round(Number(a.at.x)), y: Math.round(Number(a.at.y)) };
        const placed = placeTopics(g, a.pos);
        const was = b.topic;
        g.topics.push(topic);
        b.topic = topic.id;
        b.updatedAt = g.updatedAt = now;
        writeJson(graphFile, g);
        remember('topicNew', String(b.title ?? a.id), () => {
          const g2 = readJson<any>(graphFile, null);
          const b2 = g2?.bubbles.find((x: any) => x.id === a.id);
          if (!b2) throw new Error('пузыря уже нет — отменить нельзя');
          if (was) b2.topic = was;
          else delete b2.topic;
          if (!g2.bubbles.some((x: any) => x.topic === topic.id)) g2.topics = g2.topics.filter((t: any) => t.id !== topic.id);
          unplaceTopics(g2, placed);
          g2.updatedAt = new Date().toISOString();
          writeJson(graphFile, g2);
        });
        return { ok: true, topic: topic.id };
      }
      case 'topicSet': {
        const g = readJson<any>(graphFile, null);
        const t = g?.topics?.find((x: any) => x.id === a.id);
        if (!t) throw new Error('такой группы нет');
        const before = { title: t.title, titleEn: t.titleEn, hue: t.hue };
        if (a.title != null) {
          const title = String(a.title).replace(/\s+/g, ' ').trim().slice(0, 40);
          if (!title) throw new Error('у группы должно быть название');
          t.title = title;
          delete t.titleEn; // своё название одно на оба языка
        }
        if (a.hue != null) {
          const h = Number(a.hue);
          if (!Number.isFinite(h)) throw new Error('цвет группы — число от 0 до 360');
          t.hue = ((Math.round(h) % 360) + 360) % 360;
        }
        g.updatedAt = now;
        writeJson(graphFile, g);
        remember('topicSet', before.title, () => {
          const g2 = readJson<any>(graphFile, null);
          const t2 = g2?.topics?.find((x: any) => x.id === a.id);
          if (!t2) throw new Error('группы уже нет — отменить нельзя');
          t2.title = before.title;
          t2.hue = before.hue;
          if (before.titleEn) t2.titleEn = before.titleEn;
          else delete t2.titleEn;
          g2.updatedAt = new Date().toISOString();
          writeJson(graphFile, g2);
        });
        return { ok: true };
      }
      // Группу за название бросили на другую группу: все её пузыри переходят туда. Отмена возвращает каждый на место.
      case 'topicMerge': {
        const g = readJson<any>(graphFile, null);
        if (!g?.topics?.length) throw new Error('в проекте нет тем');
        if (typeof a.from !== 'string' || typeof a.to !== 'string' || a.from === a.to) throw new Error('соединить: нужны две разные группы');
        if (!g.topics.some((t: any) => t.id === a.from) || !g.topics.some((t: any) => t.id === a.to)) throw new Error('такой группы нет');
        const moved: string[] = [];
        for (const b of g.bubbles) {
          if (b.topic !== a.from || b.archived) continue;
          b.topic = a.to;
          b.updatedAt = now;
          moved.push(b.id);
        }
        if (!moved.length) throw new Error('в группе нет пузырей');
        const placed = placeTopics(g, a.pos);
        g.updatedAt = now;
        writeJson(graphFile, g);
        const titleTo = g.topics.find((t: any) => t.id === a.to)?.title ?? a.to;
        remember('topicMerge', String(titleTo), () => {
          const g2 = readJson<any>(graphFile, null);
          if (!g2?.bubbles) throw new Error('данных уже нет — отменить нельзя');
          for (const b of g2.bubbles) if (moved.includes(b.id) && b.topic === a.to) b.topic = a.from;
          unplaceTopics(g2, placed);
          g2.updatedAt = new Date().toISOString();
          writeJson(graphFile, g2);
        });
        return { ok: true, moved: moved.length };
      }
      case 'topicPlace': {
        // пользователь расставил группы на графе сам: запоминаем место каждой
        const g = readJson<any>(graphFile, null);
        if (!g?.topics?.length || !a.pos || typeof a.pos !== 'object') throw new Error('места групп: нужен набор «группа — место»');
        const before = new Map<string, any>(g.topics.map((t: any) => [t.id, t.pos]));
        let n = 0;
        for (const t of g.topics) {
          const p = a.pos[t.id];
          if (!p || !Number.isFinite(Number(p.x)) || !Number.isFinite(Number(p.y))) continue;
          t.pos = { x: Math.round(Number(p.x)), y: Math.round(Number(p.y)) };
          n++;
        }
        if (!n) throw new Error('места групп: ни одной известной группы');
        g.updatedAt = now;
        writeJson(graphFile, g);
        remember('topicPlace', '', () => {
          const g2 = readJson<any>(graphFile, null);
          if (!g2?.topics) throw new Error('групп уже нет — отменить нельзя');
          for (const t of g2.topics) {
            if (!before.has(t.id)) continue;
            const was = before.get(t.id);
            if (was) t.pos = was;
            else delete t.pos;
          }
          g2.updatedAt = new Date().toISOString();
          writeJson(graphFile, g2);
        });
        return { ok: true };
      }
      case 'topicOrder': {
        const g = readJson<any>(graphFile, null);
        const cur: string[] = (g?.topics ?? []).map((t: any) => t.id);
        const ids: string[] = Array.isArray(a.ids) ? a.ids.map(String) : [];
        if (!cur.length || ids.length !== cur.length || new Set(ids).size !== ids.length || ids.some((id) => !cur.includes(id))) throw new Error('порядок групп: нужен полный список тех же групп');
        g.topics = ids.map((id) => g.topics.find((t: any) => t.id === id));
        g.updatedAt = now;
        writeJson(graphFile, g);
        remember('topicOrder', '', () => {
          const g2 = readJson<any>(graphFile, null);
          if (!g2?.topics) throw new Error('групп уже нет — отменить нельзя');
          const rest = g2.topics.filter((t: any) => !cur.includes(t.id));
          g2.topics = [...cur.map((id) => g2.topics.find((t: any) => t.id === id)).filter(Boolean), ...rest];
          g2.updatedAt = new Date().toISOString();
          writeJson(graphFile, g2);
        });
        return { ok: true };
      }
      // Порядок очереди с экрана (list-views): перенос в «Списке» и в «Канбане». Пишет то же поле, что `screen queue`.
      case 'queue': {
        const g = readJson<any>(graphFile, null);
        if (!g) throw new Error('graph.json не найден');
        const ids: string[] = Array.isArray(a.ids) ? [...new Set<string>(a.ids.map(String))] : [];
        const live = new Set(g.bubbles.filter((b: any) => !b.archived && b.status === 'new').map((b: any) => b.id));
        if (!ids.length || ids.some((id) => !live.has(id))) throw new Error('порядок очереди: только новые задачи');
        const was: string[] | undefined = g.queue ? [...g.queue] : undefined;
        g.queue = ids;
        g.updatedAt = now;
        writeJson(graphFile, g);
        remember('queue', '', () => {
          const g2 = readJson<any>(graphFile, null);
          if (!g2) throw new Error('graph.json не найден');
          if (was) g2.queue = was;
          else delete g2.queue;
          g2.updatedAt = new Date().toISOString();
          writeJson(graphFile, g2);
        });
        return { ok: true };
      }
      // Свой порядок колонки канбана или раздела списка (kanban-ticktick): «В работе», «Ждёт тебя», «Готово». Пишет то же поле, что `screen order`.
      case 'order': {
        const g = readJson<any>(graphFile, null);
        if (!g) throw new Error('graph.json не найден');
        const col = String(a.col);
        if (!['working', 'waiting', 'done'].includes(col)) throw new Error('порядок: колонка working, waiting или done');
        const ids: string[] = Array.isArray(a.ids) ? [...new Set<string>(a.ids.map(String))].filter((id) => g.bubbles.some((b: any) => b.id === id && !b.archived)) : [];
        if (!ids.length) throw new Error('порядок: нет задач');
        const was: string[] | undefined = g.order?.[col] ? [...g.order[col]] : undefined;
        g.order = { ...(g.order ?? {}), [col]: ids };
        g.updatedAt = now;
        writeJson(graphFile, g);
        remember('order', '', () => {
          const g2 = readJson<any>(graphFile, null);
          if (!g2) throw new Error('graph.json не найден');
          g2.order = { ...(g2.order ?? {}) };
          if (was) g2.order[col] = was;
          else delete g2.order[col];
          if (!Object.keys(g2.order).length) delete g2.order;
          g2.updatedAt = new Date().toISOString();
          writeJson(graphFile, g2);
        });
        return { ok: true };
      }
      case 'focus': {
        const g = readJson<any>(graphFile, null);
        if (!g) throw new Error('graph.json не найден');
        if (a.id && !g.bubbles.some((b: any) => b.id === a.id)) throw new Error('фокус на несуществующий пузырь');
        g.focus = a.id ? { id: String(a.id), at: now } : null;
        g.updatedAt = now;
        writeJson(graphFile, g);
        return { ok: true };
      }
      case 'archiveDone': {
        const g = readJson<any>(graphFile, null);
        if (!g) throw new Error('graph.json не найден');
        let count = 0;
        const ids: string[] = [];
        for (const b of g.bubbles) {
          if (b.status !== 'done' || b.archived || openIn(g, b.id).length) continue;
          ids.push(b.id);
          // закреплённый пузырь — виджет: с графа уходит, а на экране остаётся
          b.archived = { at: now, by: 'user', reason: T('Принято пользователем', 'Accepted by the user'), ...(b.pinned ? { widget: true } : {}) };
          b.history = b.history ?? [];
          b.history.push({ at: now, type: 'archived', by: 'user' });
          b.updatedAt = now;
          count++;
        }
        if (count) {
          g.updatedAt = now;
          writeJson(graphFile, g);
          remember('archiveDone', String(count), () => {
            const cur = readJson<any>(graphFile, null);
            for (const b of cur?.bubbles ?? [])
              if (ids.includes(b.id) && b.archived?.at === now) {
                delete b.archived;
                b.history = (b.history ?? []).filter((e: any) => !(e.at === now && e.type === 'archived'));
              }
            cur.updatedAt = new Date().toISOString();
            writeJson(graphFile, cur);
          });
        }
        return { count };
      }
      case 'visit': {
        const file = path.join(dir(), 'state.json');
        const s = readJson<any>(file, {});
        s.prevVisit = s.lastVisit ?? null;
        s.lastVisit = now;
        s.acks = {};
        writeJson(file, s);
        return s;
      }
      case 'ack': {
        const file = path.join(dir(), 'state.json');
        const s = readJson<any>(file, {});
        s.acks = { ...(s.acks ?? {}), [String(a.id)]: now };
        s.seen = { ...(s.seen ?? {}), [String(a.id)]: now };
        // открыл пузырь — отметка «непрочитано» снята
        if (s.unread) delete s.unread[String(a.id)];
        writeJson(file, s);
        return s;
      }
      // пользователь сам отметил пузырь непрочитанным: синяя точка вернётся и простоит, пока он его не откроет
      case 'unread': {
        const file = path.join(dir(), 'state.json');
        const s = readJson<any>(file, {});
        s.unread = { ...(s.unread ?? {}), [String(a.id)]: now };
        writeJson(file, s);
        return s;
      }
      // пользователь закрыл окно «Что нового»: версии до этой он видел
      case 'seenVersion': {
        const v = Number(a.version);
        if (!Number.isInteger(v) || v < 0 || v > 100000) throw new Error('номер версии — целое число');
        const file = path.join(dir(), 'state.json');
        const s = readJson<any>(file, {});
        s.seenVersion = v;
        writeJson(file, s);
        return s;
      }
      case 'replay': {
        const file = path.join(dir(), 'state.json');
        const s = readJson<any>(file, {});
        if (s.prevVisit) s.lastVisit = s.prevVisit;
        s.acks = {};
        writeJson(file, s);
        return s;
      }
      case 'ruleOk':
      case 'ruleNo': {
        // Правило, предложенное в подключённом проекте, подтверждает или отклоняет только сам человек — кнопкой в настройках.
        // У команды Claude такой возможности нет нарочно: иначе чат проекта сам себе подтверждал бы «правила» (обзор 30.11).
        const home = process.env.SCREEN_RELEASES ? path.dirname(path.resolve(process.env.SCREEN_RELEASES)) : path.join(process.env.HOME ?? root, '.ekran');
        const file = path.join(home, 'rules.json');
        const list = readJson<any[]>(file, []);
        const i = list.findIndex((r: any) => r?.pending && r.text === a.text && (r.at ?? '') === (a.at ?? ''));
        if (i < 0) throw new Error('такого предложенного правила уже нет');
        if (a.type === 'ruleOk') delete list[i].pending;
        else list.splice(i, 1);
        const tmp = `${file}.${process.pid}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(list, null, 2));
        fs.renameSync(tmp, file);
        return { ok: true };
      }
      case 'settings': {
        const file = path.join(dir(), 'settings.json');
        if (!a.patch || typeof a.patch !== 'object' || Array.isArray(a.patch)) throw new Error('настройки меняются набором полей');
        const s = { ...readJson<any>(file, {}), ...a.patch };
        writeJson(file, s);
        return s;
      }
      default:
        throw new Error(`неизвестное действие: ${a.type}`);
    }
  };

  /**
   * Экран слушает только этот компьютер, но открытый в браузере посторонний сайт тоже может слать запросы на localhost.
   * Поэтому к данным пускаем только свои страницы: адрес — localhost, источник запроса — тоже localhost,
   * запись — только настоящим JSON (такой запрос чужой сайт без разрешения отправить не может).
   */
  const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
  const hostOf = (v: string | undefined) => {
    if (!v) return null;
    try {
      return new URL(v.includes('://') ? v : `http://${v}`).hostname;
    } catch {
      return null;
    }
  };
  const foreign = (req: IncomingMessage) => {
    const host = hostOf(req.headers.host);
    if (!host || !LOCAL.has(host)) return 'чужой адрес';
    const origin = req.headers.origin;
    if (origin === 'null') return 'запрос без источника';
    if (origin) {
      // источник должен совпадать с самим экраном вместе с портом: страница с соседнего localhost:3000 — тоже посторонняя
      let same = false;
      try {
        same = new URL(origin).host === req.headers.host;
      } catch {
        same = false;
      }
      if (!same) return 'запрос с постороннего сайта';
    }
    const type = String(req.headers['content-type'] ?? '').toLowerCase();
    // звук для распознавания — единственное, что принимается не как JSON; такой тип чужой сайт без разрешения тоже не отправит
    const audio = (req.url ?? '').split('?')[0] === '/api/voice/transcribe' && /^(audio\/|application\/octet-stream)/.test(type);
    // файл в разговор пузыря — тоже телом как есть; тип application/octet-stream чужой сайт без разрешения не отправит
    const upload = (req.url ?? '').split('?')[0] === '/api/upload' && type.startsWith('application/octet-stream');
    if (req.method === 'POST' && !type.startsWith('application/json') && !audio && !upload) return 'запись принимается только как JSON';
    return null;
  };

  /**
   * Файл, который пользователь прикрепил в разговоре пузыря (решение 21A): перетащил на поле, вставил ⌘V или выбрал скрепкой.
   * Ложится в папку медиа этого пузыря — media/<id пузыря>/<чистое имя>; одноимённый не затирается, получает -2, -3…
   * Пишется сначала во временный файл: оборванная или слишком большая загрузка ничего не оставляет.
   */
  const upload = (req: IncomingMessage) =>
    new Promise<{ path: string; name: string; size: number }>((resolve, reject) => {
      const q = new URL(req.url ?? '', 'http://x').searchParams;
      const bubble = String(q.get('bubble') ?? '');
      const fail = (msg: string) => {
        req.resume();
        reject(new Error(msg));
      };
      if (!/^[a-z0-9][a-z0-9-]{0,127}$/.test(bubble)) return fail('файл — к пузырю: нужен его id');
      // «inbox» — файлы к новой просьбе из строки внизу: пузыря у неё ещё нет, лежат в media/inbox
      if (bubble !== 'inbox' && !readJson<any>(path.join(dir(), 'graph.json'), null)?.bubbles?.some((b: any) => b.id === bubble)) return fail(`пузыря ${bubble} нет`);
      const declared = Number(req.headers['content-length']);
      if (Number.isFinite(declared) && declared > UPLOAD_MAX) return fail('файл больше 50 МБ');
      const base = path.join(dir(), 'media');
      const folder = path.join(base, bubble);
      fs.mkdirSync(folder, { recursive: true });
      // папка пузыря не должна быть ссылкой наружу: пишем только внутрь медиа этого экрана
      if (!fs.realpathSync(folder).startsWith(fs.realpathSync(base) + path.sep)) return fail('папка пузыря ведёт за пределы медиа экрана');
      const name = cleanFileName(q.get('name'));
      const tmp = path.join(folder, `.upload-${process.pid}-${Math.random().toString(36).slice(2, 8)}.tmp`);
      const out = fs.createWriteStream(tmp);
      let size = 0;
      let dead = false;
      const drop = (msg: string) => {
        if (dead) return;
        dead = true;
        out.destroy();
        fs.rmSync(tmp, { force: true });
        req.resume();
        reject(new Error(msg));
      };
      req.on('data', (c: Buffer) => {
        if (dead) return;
        size += c.length;
        if (size > UPLOAD_MAX) return drop('файл больше 50 МБ');
        if (!out.write(c)) {
          req.pause();
          out.once('drain', () => req.resume());
        }
      });
      req.on('error', () => drop('загрузка оборвалась'));
      req.on('aborted', () => drop('загрузка оборвалась'));
      req.on('end', () => {
        if (dead) return;
        out.end(() => {
          if (!size) return drop('пустой файл');
          const ext = path.extname(name);
          const stem = name.slice(0, name.length - ext.length);
          let final = name;
          for (let i = 2; fs.existsSync(path.join(folder, final)); i++) final = `${stem}-${i}${ext}`;
          fs.renameSync(tmp, path.join(folder, final));
          resolve({ path: `${bubble}/${final}`, name: final, size });
        });
      });
    });

  /**
   * Пути к файлам в отчёте нажимаются (решение 21C): щелчок — показать файл в Finder, значок рядом — открыть.
   * Корень — папка проекта этого экрана: у подключённого проекта — та, что записана в attached.json, у рабочей папки — сама программа.
   * Ещё можно открыть файлы из медиа этого экрана (прикреплённые в разговоре). Всё, что вне этих папок, — отказ.
   */
  const projectRoot = () => {
    try {
      const p = JSON.parse(fs.readFileSync(path.join(dir(), 'attached.json'), 'utf8'))?.project;
      if (typeof p === 'string' && path.isAbsolute(p) && fs.statSync(p).isDirectory()) return p;
    } catch {
      /* экран не подключён к проекту */
    }
    return root;
  };
  const real = (p: string) => {
    try {
      return fs.realpathSync(p);
    } catch {
      return null;
    }
  };
  /**
   * Исходник файла из медиа в папке проекта (пузырь media-vanish, 18.12.2026). Сначала — запись команды media
   * (media/.from.json), если файл там того же размера. Иначе, если файл положен жёсткой ссылкой, — тот же файл в папке
   * проекта: обход с пределом (папки с точкой, node_modules и данные экрана пропускаются), ответ помнится.
   * Нет исходника в папке проекта — null, и меню показывает копию в медиа, как раньше.
   */
  const originMemo = new Map<string, string | null>();
  const mediaOrigin = (name: string, abs: string): string | null => {
    const top = real(projectRoot());
    if (!top) return null;
    const data = real(dir()) ?? dir();
    const inProject = (x: string) => x.startsWith(top + path.sep) && x !== data && !x.startsWith(data + path.sep);
    let st: fs.Stats;
    try {
      st = fs.statSync(abs);
    } catch {
      return null;
    }
    const rec = readJson<Record<string, { src?: unknown }>>(path.join(dir(), 'media', '.from.json'), {})?.[name]?.src;
    if (typeof rec === 'string') {
      const r = real(rec);
      try {
        if (r && inProject(r) && fs.statSync(r).isFile() && fs.statSync(r).size === st.size) return r;
      } catch {
        /* исходник пропал — ищем дальше */
      }
    }
    if (st.nlink < 2) return null;
    const key = `${st.dev}:${st.ino}`;
    const was = originMemo.get(key);
    if (was !== undefined && (was === null || fs.existsSync(was))) return was;
    let found: string | null = null;
    const until = Date.now() + 1500;
    let seen = 0;
    const queue = [top];
    while (queue.length && !found && seen < 40000 && Date.now() < until) {
      const d = queue.shift() as string;
      let list: fs.Dirent[] = [];
      try {
        list = fs.readdirSync(d, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const e of list) {
        seen++;
        const p = path.join(d, e.name);
        if (e.isDirectory()) {
          if (!e.name.startsWith('.') && e.name !== 'node_modules' && p !== data) queue.push(p);
        } else if (e.isFile() && inProject(p)) {
          try {
            const s = fs.statSync(p);
            if (s.ino === st.ino && s.dev === st.dev) {
              found = p;
              break;
            }
          } catch {
            /* файл исчез во время обхода */
          }
        }
      }
    }
    // обход не успел — промах не запоминаем: в следующий раз ищем снова
    if (found || !queue.length) originMemo.set(key, found);
    return found;
  };
  /** Путь из отчёта → настоящий путь внутри корня проекта или медиа экрана. null — вне их или файла нет. */
  const resolveFile = (raw: unknown): { abs: string | null; inside: boolean } => {
    let p = String(raw ?? '').trim().replace(/^`|`$/g, '');
    if (!p || p.length > 1000 || p.includes('\0') || /^[a-z]+:\/\//i.test(p)) return { abs: null, inside: false };
    p = p.replace(/:\d+(?::\d+)?$/, ''); // src/app.ts:120 — строка в файле
    if (p.startsWith('~/')) p = path.join(os.homedir(), p.slice(2));
    const top = projectRoot();
    const abs = path.isAbsolute(p) ? path.normalize(p) : path.resolve(top, p);
    const bases = [top, path.join(dir(), 'media')];
    const roots = bases.map(real).filter((x): x is string => !!x);
    const under = (x: string, list: string[]) => list.some((r) => x === r || x.startsWith(r + path.sep));
    const within = (x: string) => under(x, roots);
    // сначала сам путь (как написан и через настоящие папки), потом — куда он ведёт на самом деле: ссылка изнутри наружу тоже вне корня
    if (!under(abs, [...bases, ...roots]) && !within(path.resolve(real(path.dirname(abs)) ?? path.dirname(abs), path.basename(abs)))) return { abs: null, inside: false };
    const r = real(abs);
    if (!r) return { abs: null, inside: true };
    return within(r) ? { abs: r, inside: true } : { abs: null, inside: false };
  };
  /**
   * Файл вне папки проекта (соседний проект, «../…/файл.mp4»): его можно только показать в Finder — не открыть программой
   * и не отдать странице. Только внутри домашней папки человека (журнал проекта, 04.12.2026: путь был серым, без щелчка).
   */
  const resolveOutside = (raw: unknown): string | null => {
    let p = String(raw ?? '').trim().replace(/^`|`$/g, '');
    if (!p || p.length > 1000 || p.includes('\0') || /^[a-z]+:\/\//i.test(p)) return null;
    p = p.replace(/:\d+(?::\d+)?$/, '');
    if (p.startsWith('~/')) p = path.join(os.homedir(), p.slice(2));
    const r = real(path.isAbsolute(p) ? path.normalize(p) : path.resolve(projectRoot(), p));
    const home = real(os.homedir());
    return r && home && r.startsWith(home + path.sep) ? r : null;
  };
  /** Проверка без запуска: SCREEN_OPEN_DRY=1 — только сказать, что открыли бы (для самопроверки и проверки на копии). */
  // Картинку «Открыть в программе» открывает Photoshop, если он стоит (пользователь, 20.12.2026: «только для изображений — в моём фотошопе 2027»).
  // Берётся самый новый «Adobe Photoshop …» из /Applications; нет его — открывает программа Mac по умолчанию. SCREEN_IMAGE_APP — для проб.
  const IMAGE = /\.(png|jpe?g|webp|gif|heic|tiff?|bmp|psd)$/i;
  const imageApp = (): string | null => {
    if (process.env.SCREEN_IMAGE_APP != null) return process.env.SCREEN_IMAGE_APP || null;
    if (process.platform !== 'darwin') return null;
    try {
      const apps = fs
        .readdirSync('/Applications')
        .filter((d) => /^Adobe Photoshop/.test(d))
        .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
      for (const d of apps) {
        const inner = path.join('/Applications', d, `${d.replace(/\.app$/, '')}.app`);
        if (d.endsWith('.app')) return path.join('/Applications', d);
        if (fs.existsSync(inner)) return inner;
      }
    } catch {
      /* папки нет — по умолчанию */
    }
    return null;
  };
  const openFile = (abs: string, reveal: boolean) =>
    new Promise<{ ran: string[] }>((resolve, reject) => {
      const app = !reveal && IMAGE.test(abs) ? imageApp() : null;
      const args = reveal ? ['-R', abs] : app ? ['-a', app, abs] : [abs];
      if (process.env.SCREEN_OPEN_DRY === '1') {
        console.log(`[экран] открыл бы: open ${args.join(' ')}`);
        return resolve({ ran: ['open', ...args] });
      }
      execFile('open', args, { timeout: 10_000 }, (e) => (e ? reject(new Error(`не открылось: ${e.message}`)) : resolve({ ran: ['open', ...args] })));
    });

  const middleware: Connect.NextHandleFunction = async (req, res, next) => {
    const url = (req.url ?? '').split('?')[0];
    if (url.startsWith('/api/') || url.startsWith('/media/')) {
      const why = foreign(req);
      if (why) return send(res, 403, { ok: false, error: `отказано: ${why}` });
    }
    // Служебные адреса среды разработки (например, «открой файл в редакторе») раньше отвечали и чужому сайту (обзор 30.11)
    if (url.startsWith('/__')) {
      const site = String(req.headers['sec-fetch-site'] ?? '');
      if (foreign(req) || site === 'cross-site' || site === 'same-site') return send(res, 403, { ok: false, error: 'отказано: служебный адрес только для самого экрана' });
    }
    // Файлы данных отдаются только через /api и /media. Напрямую (как обычные файлы проекта) — никому.
    let plain = url;
    try {
      plain = decodeURIComponent(url);
    } catch {
      /* оставляем как есть */
    }
    if (/\/screen\/(data|workspaces|\.backups|\.locks)(\/|$)/.test(plain) || plain.includes('/.ekran/')) return send(res, 403, { ok: false, error: 'отказано: данные отдаются только самому экрану' });
    try {
      if (url === '/api/data' && req.method === 'GET') {
        const have = new URL(req.url ?? '', 'http://x').searchParams.get('have') ?? '';
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        return res.end(snapshotText(/^[0-9a-f.-]{0,80}$/.test(have) ? have : ''));
      }
      // «Проверить обновления» в настройках (решение 288): спросить GitHub сейчас, не дожидаясь суток
      if (url === '/api/update-check' && req.method === 'GET') {
        latestOnGithub(true);
        for (let i = 0; i < 40 && updateAsking; i++) await new Promise((r) => setTimeout(r, 200));
        let latest = 0;
        try {
          latest = JSON.parse(fs.readFileSync(updateCache, 'utf8')).latest ?? 0;
        } catch {
          /* не спросили — нет сети */
        }
        return send(res, 200, { latest, page: GITHUB_PAGE });
      }
      // «Экран сегодня: N% лимитов» в настройках, раздел «О программе»
      if (url === '/api/limits' && req.method === 'GET') {
        let v = readLimits();
        if (!v || !(Date.now() - Date.parse(v.at ?? '') < LIMITS_EVERY)) {
          refreshLimits();
          // итога ещё нет совсем — подождать первый подсчёт (обычно пара секунд)
          for (let i = 0; i < 75 && !v && limitsBusy; i++) await new Promise((r) => setTimeout(r, 200));
          if (!v) v = readLimits();
        }
        return send(res, 200, { limits: v, busy: limitsBusy });
      }
      // «Мой Claude» (за флагом ?try=my-claude): из чего состоит начало разговора с Claude — только чтение, только этот компьютер
      if (url === '/api/my-claude' && req.method === 'GET') {
        const data = dir();
        const at = data.indexOf(`${path.sep}.ekran${path.sep}`);
        const project = at > 0 ? data.slice(0, at) : root;
        return send(res, 200, await myClaude(project, readRules() as { text: string }[]));
      }
      // Мои проекты с Экраном (пузырь projects-widget): подключённые проекты, их версии против полки и запущен ли экран — только чтение
      if (url === '/api/projects' && req.method === 'GET') {
        const home = process.env.SCREEN_RELEASES ? path.dirname(path.resolve(process.env.SCREEN_RELEASES)) : path.join(process.env.HOME ?? root, '.ekran');
        return send(res, 200, await projectsInfo(home));
      }
      if (url === '/api/usage' && req.method === 'POST') {
        usage((await readBody(req))?.events);
        return send(res, 200, { ok: true });
      }
      if (url === '/api/events' && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
        res.write('retry: 2000\n\n');
        listeners.add(res);
        const beat = setInterval(() => res.write(': жив\n\n'), 25_000);
        req.on('close', () => {
          clearInterval(beat);
          listeners.delete(res);
        });
        return;
      }
      if (url === '/api/voice' && req.method === 'GET') return send(res, 200, voice.status(new URL(req.url ?? '', 'http://x').searchParams.get('lang')));
      if (url === '/api/voice/transcribe' && req.method === 'POST') {
        const q = new URL(req.url ?? '', 'http://x').searchParams;
        return send(res, 200, { ok: true, ...(await voice.transcribe(await readAudio(req), q.get('lang'), q.get('speech'))) });
      }
      if (url === '/api/voice/rec' && req.method === 'POST') {
        const b = await readBody(req);
        return send(res, 200, { ok: true, ...(await voice.recAction(b?.action, b?.lang, b?.speech)) });
      }
      if (url === '/api/voice/dictate' && req.method === 'POST') return send(res, 200, { ok: true, ...(await voice.dictate((await readBody(req))?.lang)) });
      if (url === '/api/voice/settings' && req.method === 'POST') {
        const b = await readBody(req);
        return send(res, 200, voice.openSettings(b?.pane, b?.lang));
      }
      if (url === '/api/voice/model' && req.method === 'POST') {
        const b = await readBody(req);
        return send(res, 200, voice.modelAction(b?.action, b?.lang));
      }
      if (url === '/api/upload' && req.method === 'POST') return send(res, 200, { ok: true, result: await upload(req) });
      // есть ли такие файлы в проекте — одним запросом на все пути отчёта
      if (url === '/api/file/exists' && req.method === 'POST') {
        const body = await readBody(req);
        const paths: unknown[] = body?.paths;
        if (!Array.isArray(paths) || paths.length > 400) throw new Error('пути — списком, не больше 400');
        // inside: путь из простого текста отчёта, без обратных кавычек (пузырь file-path-links) — считается только внутри папки проекта
        const onlyInside = body?.inside === true;
        const isFile = (p: unknown) => {
          const f = resolveFile(p);
          const abs = f.abs ?? (f.inside || onlyInside ? null : resolveOutside(p));
          try {
            // папка (study/notes/) — тоже есть: в списке файлов её показывают в Finder, а не пишут «файла нет»
            const st = abs ? fs.statSync(abs) : null;
            return !!st && (st.isFile() || st.isDirectory());
          } catch {
            return false;
          }
        };
        return send(res, 200, { ok: true, result: Object.fromEntries(paths.map((p) => [String(p), isFile(p)])) });
      }
      // Сколько кадров в секунде у ролика из медиа: плеер по ним шагает и называет кадр (frame-names)
      if (url === '/api/media/frames' && req.method === 'POST') {
        const name = String((await readBody(req))?.name ?? '');
        const base = real(path.join(dir(), 'media'));
        const abs = base && name && !name.includes('\0') ? real(path.join(base, name)) : null;
        return send(res, 200, { ok: true, result: abs && base && abs.startsWith(base + path.sep) ? frameRate(abs) : null });
      }
      // Где на диске лежит файл из медиа: для «Копировать путь» и «Показать в Finder» в меню по правой кнопке (media-menu).
      // Только внутри папки медиа этого экрана; ссылка наружу не считается.
      if (url === '/api/media/where' && req.method === 'POST') {
        const name = String((await readBody(req))?.name ?? '');
        const base = real(path.join(dir(), 'media'));
        const abs = base && name && !name.includes('\0') ? real(path.join(base, name)) : null;
        let ok = false;
        try {
          ok = !!abs && !!base && abs.startsWith(base + path.sep) && fs.statSync(abs).isFile();
        } catch {
          ok = false;
        }
        if (!ok || !abs) return send(res, 200, { ok: false, error: 'нет такого файла в медиа' });
        // Есть исходник в папке проекта — меню показывает и копирует его, а не копию Экрана: копию в скрытой media
        // легко принять за лишний повтор и убрать в Корзину (так пропали видео в одном из проектов, пузырь media-vanish)
        const origin = mediaOrigin(name, abs);
        return send(res, 200, { ok: true, result: { abs: origin ?? abs, ...(origin ? { media: abs } : {}) } });
      }
      if (url === '/api/file/open' && req.method === 'POST') {
        const b = await readBody(req);
        const f = resolveFile(b?.path);
        // голый путь из текста (inside) ведёт только внутрь папки проекта: наружу не показывается даже в Finder
        if (!f.inside && b?.inside === true) return send(res, 403, { ok: false, error: 'отказано: файл вне папки проекта' });
        if (!f.inside) {
          // вне проекта — только показать в Finder, никогда не открыть
          const out = resolveOutside(b?.path);
          if (!out) return send(res, 403, { ok: false, error: 'отказано: файл вне папки проекта' });
          return send(res, 200, { ok: true, result: { exists: true, ...(b?.how === 'open' ? { revealed: true } : {}), ...(await openFile(out, true)) } });
        }
        if (!f.abs) return send(res, 200, { ok: true, result: { exists: false } });
        // Открыть программой можно не всё (обзор 30.11: страница могла загрузить файл с командой и запустить его).
        // В папке медиа лежит то, что загружено с экрана: там открываются только картинки, видео, звук и текст.
        // В папке проекта лежат файлы самого человека: открываются все, кроме тех, что запускаются (команды, программы, ссылки, страницы).
        // Остальное и любые папки только показываются в Finder.
        const SAFE_OPEN = /\.(png|jpe?g|webp|gif|heic|tiff?|bmp|mp4|mov|m4v|webm|mp3|m4a|wav|aiff?|aac|ogg|flac|pdf|txt|md|csv)$/i;
        const RUNS = /\.(terminal|command|tool|app|sh|zsh|bash|fish|scpt|scptd|applescript|osascript|workflow|action|shortcut|pkg|mpkg|dmg|jar|jnlp|webloc|inetloc|fileloc|url|html?|xhtml|svg|py|pyw|rb|pl|php|prefpane|kext|plugin|mobileconfig|docm|xlsm|pptm)$/i;
        const mediaRoot = real(path.join(dir(), 'media'));
        const uploaded = !!mediaRoot && (f.abs === mediaRoot || f.abs.startsWith(mediaRoot + path.sep));
        let plainFile = false;
        try {
          plainFile = fs.statSync(f.abs).isFile();
        } catch {
          plainFile = false;
        }
        const reveal = b?.how !== 'open' || !plainFile || (uploaded ? !SAFE_OPEN.test(f.abs) : RUNS.test(f.abs));
        return send(res, 200, { ok: true, result: { exists: true, ...(reveal && b?.how === 'open' ? { revealed: true } : {}), ...(await openFile(f.abs, reveal)) } });
      }
      // Внешняя ссылка из Экрана — в обычном браузере человека (решение 237): встроенный браузер Claude
      // открывает «новую вкладку» на месте Экрана. Только http(s); на Mac — `open`, в остальных — отказ, и страница откроет сама.
      if (url === '/api/link/open' && req.method === 'POST') {
        const b = await readBody(req);
        let u: URL;
        try {
          u = new URL(String(b?.url ?? ''));
        } catch {
          return send(res, 400, { ok: false, error: 'не ссылка' });
        }
        if (u.protocol !== 'https:' && u.protocol !== 'http:') return send(res, 400, { ok: false, error: 'только веб-ссылки' });
        if (process.platform !== 'darwin') return send(res, 200, { ok: false, error: 'не Mac' });
        if (process.env.SCREEN_OPEN_DRY === '1') return send(res, 200, { ok: true, result: { ran: ['open', u.href] } });
        return execFile('open', [u.href], { timeout: 10_000 }, (e) => send(res, 200, e ? { ok: false, error: e.message } : { ok: true, result: { ran: ['open', u.href] } }));
      }
      if (url === '/api/action' && req.method === 'POST') {
        const body = await readBody(req);
        // Запись с экрана защищена так же, как запись командой: страж версии, замок, копия данных.
        // «Видел» и «зашёл» случаются постоянно и ничего ценного не меняют — ради них копию не делаем.
        guardVersion(dir());
        const release = await acquireAsync(dir(), `экран: ${body?.type ?? '?'}`);
        try {
          if (body?.type !== 'visit' && body?.type !== 'ack' && body?.type !== 'unread' && body?.type !== 'seenVersion' && body?.type !== 'hint') backupSnapshot(dir(), { reason: `экран: ${body?.type}` });
          return send(res, 200, { ok: true, result: act(body) });
        } finally {
          release();
        }
      }
      if (url.startsWith('/media/')) {
        const rel = decodeURIComponent(url.slice('/media/'.length));
        const base = path.join(dir(), 'media');
        const file = path.join(base, rel);
        if (!file.startsWith(base + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
          res.statusCode = 404;
          return res.end('not found');
        }
        const stat = fs.statSync(file);
        const type = MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
        res.setHeader('Content-Type', type);
        // файл из медиа не исполняется как страница экрана: присланный пользователем svg открывается без скриптов
        res.setHeader('X-Content-Type-Options', 'nosniff');
        if (type === 'image/svg+xml') res.setHeader('Content-Security-Policy', "script-src 'none'");
        res.setHeader('Cache-Control', 'no-cache');
        res.setHeader('Accept-Ranges', 'bytes');
        const range = req.headers.range;
        if (range) {
          const m = /bytes=(\d*)-(\d*)/.exec(range);
          const start = m && m[1] ? parseInt(m[1], 10) : 0;
          const end = m && m[2] ? Math.min(parseInt(m[2], 10), stat.size - 1) : stat.size - 1;
          res.statusCode = 206;
          res.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`);
          res.setHeader('Content-Length', end - start + 1);
          return fs.createReadStream(file, { start, end }).pipe(res);
        }
        res.setHeader('Content-Length', stat.size);
        return fs.createReadStream(file).pipe(res);
      }
    } catch (e) {
      // fix — какой раздел настроек macOS поможет (голосовой ввод): экран покажет кнопку «Открыть настройки»
      const fix = (e as { fix?: string }).fix;
      return send(res, 400, { ok: false, error: (e as Error).message, ...(fix ? { fix } : {}) });
    }
    next();
  };

  const watch = (server: ViteDevServer) => {
    fs.mkdirSync(dir(), { recursive: true });
    let timer: NodeJS.Timeout | null = null;
    const ping = (file: string | null) => {
      // журнал действий пишется каждые несколько секунд — перечитывать из-за него весь экран незачем
      if (file && (file.endsWith('.tmp') || file.includes('.DS_Store') || /(^|\/)usage(\.1)?\.jsonl$/.test(file))) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        server.ws.send({ type: 'custom', event: 'screen:data', data: { file } });
        tell();
      }, 60);
    };
    const w = fs.watch(dir(), { recursive: true }, (_e, file) => ping(file ? String(file) : null));
    server.httpServer?.once('close', () => {
      w.close();
      voice.stop();
    });
  };

  return {
    name: 'screen-data',
    configResolved(c) {
      root = c.root;
    },
    configureServer(server) {
      server.middlewares.use(middleware);
      server.middlewares.use(builtPage);
      watch(server);
      // страница пересобирается сама: исходники изменились и 15 секунд не трогались. Пробные экраны (SCREEN_OFF) не собирают.
      if (!devOnly() && process.env.SCREEN_AUTOBUILD !== '0') {
        let seen = '';
        let since = 0;
        let busy = false;
        let failed = '';
        const look = () => {
          if (busy || !root) return;
          let now = '';
          try {
            now = sourceStamp(root);
          } catch {
            return;
          }
          if (now === builtStamp(root) || now === failed) return void (seen = now);
          if (now !== seen) {
            seen = now;
            since = Date.now();
            return;
          }
          if (Date.now() - since < 15_000) return;
          busy = true;
          const child = spawn(process.execPath, [path.join(root, 'screen', 'tools', 'build.mjs')], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
          let out = '';
          child.stdout?.on('data', (c) => (out += c));
          child.stderr?.on('data', (c) => (out += c));
          child.on('error', () => (busy = false));
          child.on('close', (code) => {
            busy = false;
            stampAt = 0;
            if (code === 0) console.log(`[экран] ${out.trim()}`);
            else {
              failed = now;
              console.warn(`[экран] страница не пересобрана, показываю прежнюю: ${out.trim().slice(-400)}`);
            }
            tell();
            server.ws.send({ type: 'custom', event: 'screen:data', data: { file: null } });
          });
        };
        const every = setInterval(look, 5000);
        every.unref?.();
        setTimeout(look, 1500).unref?.();
        server.httpServer?.once('close', () => clearInterval(every));
      }
      // напоминания: раз в 30 секунд — одна на всю программу проверка сроков (screen remind tick, пузырь screen-schema).
      // Её же зовёт сторож чата, поэтому сроки срабатывают и при закрытом экране; уведомление показывает тот, кто сработал
      let remindBusy = false;
      const tick = () => {
        if (remindBusy) return;
        remindBusy = true;
        execFile(process.execPath, [path.join(root, 'screen', 'tools', 'screen.mjs'), 'remind', 'tick', '--quiet'], { cwd: root, timeout: 30_000, env: process.env }, () => {
          remindBusy = false;
        });
      };
      const timer = setInterval(() => void tick(), 30_000);
      timer.unref?.();
      // экран только что запустился — сразу проверяем, не пропустили ли что-то, пока он был выключен
      setTimeout(tick, 4000).unref?.();
      server.httpServer?.once('close', () => clearInterval(timer));
    },
    configurePreviewServer(server: PreviewServer) {
      server.middlewares.use(middleware);
    },
  };
}
