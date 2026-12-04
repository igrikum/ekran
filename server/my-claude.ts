/*
 * «Мой Claude» (пузырь claude-map, за флагом ?try=my-claude): из чего состоит начало каждого разговора с Claude
 * и сколько каждая часть берёт лимитов. Только чтение, только этот компьютер, наружу ничего не уходит.
 *
 * Откуда цифры. Claude Code пишет в журнал разговора (~/.claude/projects/<проект>/<id>.jsonl) то, что он положил
 * в начало разговора: свои инструкции и инструменты, список навыков, подключения, файлы правил, память, вывод хуков.
 * Там же — сколько токенов на деле занял первый ход (`usage`). Берём самый свежий разговор этого проекта.
 * Токены отдельной части — оценка по длине текста: ≈2,3 знака русского или 4 знака латиницы на токен.
 * «Когда пригодилось»: навыки — счётчик самого Claude Code (~/.claude.json, skillUsage), подключения — вызовы
 * их инструментов в журналах этого проекта (читаются один раз, дальше — только дописанное).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { forecast, readUsage } from '../screen/tools/claude-usage.mjs';

export type MyPart = {
  id: string;
  name: string;
  /** откуда это (подпись строит страница на языке кнопок) */
  src?: 'user' | 'project' | 'claudeai' | 'plugin' | 'builtin' | 'app' | 'connector' | 'service' | 'base' | 'rules-user' | 'rules-project' | 'memory' | 'prime' | 'pulse';
  /** плагин навыка, если его имя не совпадает с навыком */
  plugin?: string;
  /** у памяти — сколько заметок; у сводки Экрана — сколько правил пользователя */
  count?: number;
  layer: 'base' | 'skills' | 'mcp' | 'rules' | 'memory' | 'screen';
  scope: 'account' | 'project';
  /** токенов в начале каждого разговора */
  tokens: number;
  /** токенов на каждое сообщение (хук на каждое сообщение) */
  perMessage?: number;
  lastUsed?: string | null;
  uses?: number;
  /** можно ли выключить: встроенное в Claude Code не выключается */
  canToggle: boolean;
  /** что сказать Claude, чтобы выключить или включить (тип вещи для просьбы) */
  kind: 'skill' | 'mcp' | 'rules' | 'memory' | 'hook' | 'base';
  /** у подключения: сколько у него инструментов */
  tools?: number;
};
export type MyClaude = {
  ok: true;
  /** когда был тот разговор, по которому мерили */
  measuredAt: string | null;
  /** сколько токенов на деле заняло начало того разговора (первый ход) */
  total: number;
  parts: MyPart[];
  /** разговоров этого проекта в журналах */
  sessions: number;
  /** части подогнаны под точный состав окна, который отдало приложение Claude (а не только под первый ход по журналу) */
  exact?: { at: string } | null;
  /** точные проценты лимитов на весь аккаунт: приложение Claude (get_usage) или строка состояния в терминале */
  plan?: { name: string | null; at: string; source: 'app' | 'cli'; windows: { id: string; label: string; pct: number; resetsAt: string | null; ends?: unknown }[] } | null;
  /** окно разговора этого проекта ровно как в панели Claude (get_usage): занято, размер, процент, где сжатие, части */
  context?: MyContext | null;
  why?: string;
};
export type MyContext = { at: string; used: number; window: number; pct: number | null; compactAt: number | null; categories: { name: string; tokens: number; percent?: number }[] };

const CYR = /[Ѐ-ӿ]/g;
/** Оценка токенов по длине текста: русский — ≈2,3 знака на токен, остальное — ≈4. */
export function tokensOf(text: string) {
  if (!text) return 0;
  const cyr = text.match(CYR)?.length ?? 0;
  return Math.round(cyr / 2.3 + (text.length - cyr) / 4);
}

/** Папка проекта в ~/.claude/projects: все знаки, кроме латиницы и цифр, становятся «-». */
export const projectSlug = (dir: string) => dir.replace(/[^A-Za-z0-9]/g, '-');

const readJson = <T,>(file: string, fallback: T): T => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch {
    return fallback;
  }
};

/* ───── Журналы: когда последний раз вызывали инструмент подключения или навык ───── */

type Seen = { at: string; n: number };
type FileScan = { size: number; offset: number; tools: Map<string, Seen>; skills: Map<string, Seen>; texts: Map<string, string> };
const scans = new Map<string, FileScan>();
const TOOL_USE = /"type":"tool_use","id":"[^"]+","name":"([^"]+)","input":(\{"skill":"([^"]+)")?/g;
const STAMP = /"timestamp":"([^"]+)"/g;

const bump = (m: Map<string, Seen>, key: string, at: string) => {
  const s = m.get(key);
  if (!s) m.set(key, { at, n: 1 });
  else {
    s.n++;
    if (at > s.at) s.at = at;
  }
};

/** Прочитать журнал с того места, где остановились в прошлый раз (журнал только дописывается). */
async function scanFile(file: string) {
  let st: fs.Stats;
  try {
    st = fs.statSync(file);
  } catch {
    return null;
  }
  let sc = scans.get(file);
  if (!sc || st.size < sc.offset) sc = { size: 0, offset: 0, tools: new Map(), skills: new Map(), texts: new Map() };
  if (st.size === sc.offset) return sc;
  const stream = fs.createReadStream(file, { start: sc.offset, end: st.size - 1, encoding: 'utf8' });
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
  let read = sc.offset;
  for await (const line of rl) {
    read += Buffer.byteLength(line, 'utf8') + 1;
    // пояснения подключений: по ним узнаём имя подключения claude.ai (в журнале оно записано номером)
    if (line.includes('"mcp_instructions_delta"')) {
      try {
        for (const b of JSON.parse(line).attachment?.addedBlocks ?? []) {
          const m = /^## ([^\n]+)\n/.exec(b);
          if (m) sc.texts.set(m[1], b);
        }
      } catch {
        /* строка недописана */
      }
      continue;
    }
    if (!line.includes('"tool_use"') || !line.includes('"role":"assistant"')) continue;
    let at = '';
    for (const m of line.matchAll(STAMP)) at = m[1];
    for (const m of line.matchAll(TOOL_USE)) {
      const name = m[1];
      if (name === 'Skill' && m[3]) bump(sc.skills, m[3], at);
      else if (name.startsWith('mcp__')) bump(sc.tools, name.split('__')[1] ?? name, at);
    }
  }
  // последняя строка могла быть недописана — тогда перечитаем её в следующий раз
  sc.offset = Math.min(read, st.size);
  sc.size = st.size;
  scans.set(file, sc);
  return sc;
}

/* ───── Начало разговора: что Claude Code положил в первый ход ───── */

type Start = {
  at: string | null;
  total: number;
  system: string;
  tools: { name: string; size: number }[];
  skillLines: Map<string, string>;
  deferred: Set<string>;
  mcpText: Map<string, string>;
  instructions: { path: string; type: string; content: string }[];
  agents: string;
  sessionHook: string;
  pulse: number[];
};

/** Прочитать начало самого свежего разговора: до первого ответа Claude и ещё немного (подключения догружаются чуть позже). */
async function readStart(file: string): Promise<Start> {
  const s: Start = { at: null, total: 0, system: '', tools: [], skillLines: new Map(), deferred: new Set(), mcpText: new Map(), instructions: [], agents: '', sessionHook: '', pulse: [] };
  const stream = fs.createReadStream(file, { encoding: 'utf8', end: 12 * 1024 * 1024 });
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
  let replies = 0;
  for await (const line of rl) {
    if (!line.includes('"attachment"') && !line.includes('"usage"')) continue;
    let j: { attachment?: Record<string, unknown>; message?: { role?: string; usage?: Record<string, number> }; timestamp?: string };
    try {
      j = JSON.parse(line);
    } catch {
      continue;
    }
    const a = j.attachment as Record<string, any> | undefined;
    if (a) {
      switch (a.type) {
        case 'prompt_snapshot':
          s.system = (a.systemPrompt ?? []).join('\n');
          if (Array.isArray(a.tools)) s.tools = a.tools.map((t: { name: string }) => ({ name: t.name, size: JSON.stringify(t).length }));
          break;
        case 'skill_listing':
          for (const ln of String(a.content ?? '').split('\n')) {
            const m = /^- ([^:\s]+(?::[^:\s]+)?)(?: \([^)]*\))?:/.exec(ln);
            if (m) s.skillLines.set(m[1], ln);
          }
          break;
        case 'deferred_tools_delta':
          for (const n of a.addedNames ?? []) s.deferred.add(n);
          for (const n of a.removedNames ?? []) s.deferred.delete(n);
          break;
        case 'mcp_instructions_delta':
          for (const b of a.addedBlocks ?? []) {
            const m = /^## ([^\n]+)\n/.exec(b);
            if (m) s.mcpText.set(m[1], b);
          }
          break;
        case 'instructions':
          s.instructions = (a.files ?? []).map((f: { path: string; type: string; content: string }) => ({ path: f.path, type: f.type, content: f.content ?? '' }));
          break;
        case 'agent_listing_delta':
          s.agents += (a.addedLines ?? []).join('\n');
          break;
        case 'hook_additional_context':
          if (a.hookEvent === 'SessionStart' && !s.sessionHook) s.sessionHook = (a.content ?? []).join('\n');
          else if (a.hookEvent === 'UserPromptSubmit') s.pulse.push(tokensOf((a.content ?? []).join('\n')));
          break;
      }
    }
    const u = j.message?.role === 'assistant' ? j.message.usage : undefined;
    if (u && !s.total) {
      s.total = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0);
      s.at = j.timestamp ?? null;
    }
    if (u) replies++;
    if (replies > 40 && s.pulse.length >= 3) break;
  }
  rl.close();
  stream.destroy();
  return s;
}

/* ───── Имена подключений ───── */

/** Подключения, которые даёт само приложение Claude (названия им даёт страница). */
const APP_SERVERS = new Set(['Claude_Browser', 'claude-in-chrome', 'computer-use', 'Claude_Code_iOS_Simulator', 'terminal', 'visualize', 'mcp-registry', 'scheduled-tasks']);

/** claude.ai-подключения в журнале названы номером: имя ищем в их пояснении, последнее — методом исключения. */
function nameConnectors(servers: string[], texts: Map<string, string>, known: string[]) {
  const names = new Map<string, string>();
  const ids = servers.filter((s) => /^[0-9a-f]{8}-/.test(s));
  const left = known.map((k) => k.replace(/^claude\.ai /, '')).map((k) => ({ label: /^https?:\/\//.test(k) ? (/\/\/(?:mcp\.)?([^./]+)/.exec(k)?.[1] ?? k) : k }));
  const pretty = (l: string) => l.charAt(0).toUpperCase() + l.slice(1);
  for (const id of ids) {
    const text = (texts.get(id) ?? '').toLowerCase();
    const hit = left.findIndex((k) => text.includes(k.label.toLowerCase()));
    if (hit >= 0) {
      names.set(id, pretty(left[hit].label));
      left.splice(hit, 1);
    }
  }
  const rest = ids.filter((id) => !names.has(id));
  if (rest.length === 1 && left.length === 1) names.set(rest[0], pretty(left[0].label));
  return names;
}

/* ───── Сборка ───── */

let cache: { at: number; key: string; value: MyClaude } | null = null;

export async function myClaude(projectDir: string, screenRules: { text: string }[] = []): Promise<MyClaude> {
  const home = process.env.HOME ?? os.homedir();
  const base = path.join(home, '.claude', 'projects');
  const slug = projectSlug(projectDir);
  let dirs: string[] = [];
  try {
    dirs = fs.readdirSync(base).filter((d) => d === slug || d.startsWith(`${slug}--claude-worktrees-`));
  } catch {
    /* Claude Code ещё не запускали */
  }
  const journals = dirs.flatMap((d) => {
    try {
      return fs.readdirSync(path.join(base, d)).filter((f) => f.endsWith('.jsonl')).map((f) => path.join(base, d, f));
    } catch {
      return [];
    }
  });
  const key = `${projectDir}|${journals.length}`;
  // журналы разбираем не чаще раза в минуту, а цифры от самого Claude (лимиты, окно разговора) читаем каждый раз заново
  if (cache && cache.key === key && Date.now() - cache.at < 60_000) return { ...cache.value, ...fresh(home, projectDir) };

  const stat = (f: string) => {
    try {
      return fs.statSync(f).mtimeMs;
    } catch {
      return 0;
    }
  };
  const born = (f: string) => {
    try {
      const st = fs.statSync(f);
      return st.birthtimeMs || st.mtimeMs;
    } catch {
      return 0;
    }
  };
  // мерим по самому недавно начатому разговору самого проекта (не помощника в отдельной папке: у него другое начало)
  const own = journals.filter((f) => path.basename(path.dirname(f)) === slug).sort((a, b) => born(b) - born(a));
  const latest = own[0] ?? [...journals].sort((a, b) => born(b) - born(a))[0];
  const start = latest ? await readStart(latest) : null;

  const usedTools = new Map<string, Seen>();
  const texts = new Map<string, string>();
  const usedSkills = new Map<string, Seen>();
  for (const f of journals) {
    const sc = await scanFile(f);
    if (!sc) continue;
    for (const [k, v] of sc.tools) bump2(usedTools, k, v);
    for (const [k, v] of sc.skills) bump2(usedSkills, k, v);
    for (const [k, v] of sc.texts) if (!texts.has(k)) texts.set(k, v);
  }

  const cfg = readJson<{ skillUsage?: Record<string, { usageCount?: number; lastUsedAt?: number }>; claudeAiMcpEverConnected?: string[]; mcpServers?: Record<string, unknown>; projects?: Record<string, { mcpServers?: Record<string, unknown> }> }>(path.join(home, '.claude.json'), {});
  const parts: MyPart[] = [];

  /* навыки */
  const userSkills = new Set(safeDir(path.join(home, '.claude', 'skills')));
  const projSkills = new Set(safeDir(path.join(projectDir, '.claude', 'skills')));
  for (const [name, line] of start?.skillLines ?? []) {
    const [pre, own2] = name.includes(':') ? name.split(':') : ['', name];
    const scope: MyPart['scope'] = projSkills.has(name) ? 'project' : 'account';
    const src: MyPart['src'] = projSkills.has(name) ? 'project' : userSkills.has(name) ? 'user' : pre === 'anthropic-skills' ? 'claudeai' : pre ? 'plugin' : 'builtin';
    const su = cfg.skillUsage?.[name];
    const js = usedSkills.get(name);
    const last = latestOf(su?.lastUsedAt ? new Date(su.lastUsedAt).toISOString() : null, js?.at ?? null);
    parts.push({ id: `skill:${name}`, name: own2 || name, src, ...(src === 'plugin' && pre !== own2 ? { plugin: pre } : {}), layer: 'skills', scope, tokens: tokensOf(line), lastUsed: last, uses: su?.usageCount ?? js?.n ?? 0, canToggle: src !== 'builtin', kind: 'skill' });
  }

  /* подключения */
  const servers = new Map<string, { inline: number; names: number; count: number; text: string }>();
  const touch = (s: string) => {
    let v = servers.get(s);
    if (!v) servers.set(s, (v = { inline: 0, names: 0, count: 0, text: '' }));
    return v;
  };
  for (const t of start?.tools ?? []) {
    if (!t.name.startsWith('mcp__')) continue;
    const v = touch(t.name.split('__')[1]);
    v.inline += t.size;
    v.count++;
  }
  for (const n of start?.deferred ?? []) {
    if (!n.startsWith('mcp__')) continue;
    const v = touch(n.split('__')[1]);
    v.names += n.length + 1;
    v.count++;
  }
  for (const [s, text] of start?.mcpText ?? []) touch(s).text = text;
  const named = nameConnectors([...servers.keys()], new Map([...texts, ...(start?.mcpText ?? [])]), cfg.claudeAiMcpEverConnected ?? []);
  const projMcp = new Set([...Object.keys(readJson<{ mcpServers?: object }>(path.join(projectDir, '.mcp.json'), {}).mcpServers ?? {}), ...Object.keys(cfg.projects?.[projectDir]?.mcpServers ?? {})]);
  const service: MyPart[] = [];
  for (const [s, v] of servers) {
    const tokens = Math.round(v.inline / 4) + Math.round(v.names / 4) + tokensOf(v.text);
    const u = usedTools.get(s);
    if (s.startsWith('ccd_')) {
      // служебные подключения самого приложения Claude (план, сессии, окна) — одной строкой, их не выключить
      service.push({ id: `mcp:${s}`, name: s, layer: 'mcp', scope: 'account', tokens, lastUsed: u?.at ?? null, uses: u?.n ?? 0, canToggle: false, kind: 'mcp', tools: v.count });
      continue;
    }
    const src: MyPart['src'] = named.has(s) ? 'claudeai' : projMcp.has(s) ? 'project' : APP_SERVERS.has(s) ? 'app' : 'connector';
    parts.push({ id: `mcp:${s}`, name: named.get(s) ?? s, src, layer: 'mcp', scope: projMcp.has(s) ? 'project' : 'account', tokens, lastUsed: u?.at ?? null, uses: u?.n ?? 0, canToggle: true, kind: 'mcp', tools: v.count });
  }
  if (service.length)
    parts.push({
      id: 'mcp:ccd',
      name: 'ccd',
      src: 'service',
      layer: 'mcp',
      scope: 'account',
      tokens: service.reduce((n, p) => n + p.tokens, 0),
      lastUsed: service.map((p) => p.lastUsed ?? '').sort().pop() || null,
      uses: service.reduce((n, p) => n + (p.uses ?? 0), 0),
      canToggle: false,
      kind: 'base',
      tools: service.reduce((n, p) => n + (p.tools ?? 0), 0),
    });

  /* правила и память */
  for (const f of start?.instructions ?? []) {
    if (f.type === 'AutoMem') {
      const memDir = path.dirname(f.path);
      const files = safeDir(memDir).filter((x) => x.endsWith('.md') && x !== 'MEMORY.md');
      const newest = files.map((x) => stat(path.join(memDir, x))).sort((a, b) => b - a)[0];
      parts.push({ id: 'memory', name: 'memory', src: 'memory', count: files.length, layer: 'memory', scope: 'project', tokens: tokensOf(f.content), lastUsed: newest ? new Date(newest).toISOString() : null, canToggle: false, kind: 'memory' });
    } else if (f.type === 'User') {
      parts.push({ id: 'rules:user', name: '~/.claude/CLAUDE.md', src: 'rules-user', layer: 'rules', scope: 'account', tokens: tokensOf(f.content), canToggle: false, kind: 'rules' });
    } else {
      const rel = path.relative(projectDir, f.path) || f.path;
      parts.push({ id: `rules:${rel}`, name: rel, src: 'rules-project', layer: 'rules', scope: 'project', tokens: tokensOf(f.content), canToggle: false, kind: 'rules' });
    }
  }

  /* Экран: сводка в начале разговора и подсказка на каждое сообщение */
  if (start?.sessionHook) {
    const t = tokensOf(start.sessionHook);
    const rulesT = tokensOf(screenRules.map((r) => r.text).join('\n'));
    parts.push({ id: 'screen:prime', name: 'prime', src: 'prime', count: screenRules.length, layer: 'screen', scope: 'project', tokens: Math.max(t, rulesT), canToggle: false, kind: 'hook' });
  }
  if (start?.pulse.length) {
    const avg = start.pulse.reduce((a, b) => a + b, 0) / start.pulse.length;
    parts.push({ id: 'screen:pulse', name: 'pulse', src: 'pulse', layer: 'screen', scope: 'project', tokens: 0, perMessage: Math.round(avg), canToggle: false, kind: 'hook' });
  }

  /* сам Claude Code: его инструкции, встроенные инструменты, список помощников и всё прочее до первого ответа */
  const builtinTools = (start?.tools ?? []).filter((t) => !t.name.startsWith('mcp__')).reduce((n, t) => n + t.size, 0);
  const builtinDeferred = [...(start?.deferred ?? [])].filter((n) => !n.startsWith('mcp__')).join('\n');
  const est = tokensOf(start?.system ?? '') + Math.round(builtinTools / 4) + tokensOf(builtinDeferred) + tokensOf(start?.agents ?? '');
  parts.unshift({ id: 'base', name: 'Claude Code', src: 'base', layer: 'base', scope: 'account', tokens: est, canToggle: false, kind: 'base' });

  // Точные цифры: состав окна разговора от самого приложения Claude (get_usage). Части внутри слоя — прикидка по длине текста,
  // подогнанная под точный итог слоя. Нет точного состава — подгоняем всё под цену первого хода из журнала.
  const usage = readUsage(home) as UsageFile | null;
  const ctx = usage?.context?.[path.resolve(projectDir)];
  const exact = ctx?.categories?.length ? fitExact(parts, ctx.categories) : false;
  const firstTurn = start?.total ?? 0;
  if (!exact && firstTurn) fitTotal(parts, firstTurn);

  const value: MyClaude = {
    ok: true,
    measuredAt: start?.at ?? null,
    total: parts.reduce((n, p) => n + p.tokens, 0),
    parts,
    sessions: journals.length,
    exact: exact && ctx?.at ? { at: ctx.at } : null,
    ...fresh(home, projectDir),
    ...(start ? {} : { why: 'no-journal' }),
  };
  cache = { at: Date.now(), key, value };
  return value;
}

/** Цифры, которые приносит Claude: лимиты (с прогнозом) и окно разговора этого проекта — как есть, без пересчёта. */
function fresh(home: string, projectDir: string): Pick<MyClaude, 'plan' | 'context'> {
  const u = readUsage(home) as UsageFile | null;
  const plan = u?.plan?.windows?.length && u.planAt ? { name: u.plan.name ?? null, at: u.planAt, source: u.planSource === 'cli' ? ('cli' as const) : ('app' as const), windows: u.plan.windows.map((w) => ({ ...w, ends: forecast(w, { at: u.planAt, hist: u.hist }) })) } : null;
  const c = u?.context?.[path.resolve(projectDir)];
  const context: MyContext | null =
    c?.categories?.length && c.at && c.used && c.window ? { at: c.at, used: c.used, window: c.window, pct: c.pct ?? null, compactAt: c.compactAt ?? null, categories: c.categories.map((x) => ({ name: x.name, tokens: x.tokens, ...(typeof x.percent === 'number' ? { percent: x.percent } : {}) })) } : null;
  return { plan, context };
}

type UsageFile = {
  plan?: { name?: string | null; windows: { id: string; label: string; pct: number; resetsAt: string | null }[] };
  planAt?: string;
  planSource?: 'app' | 'cli';
  hist?: Record<string, [string, number, string][]>;
  context?: Record<string, { at: string; used?: number | null; window?: number | null; pct?: number | null; compactAt?: number | null; categories: { name: string; tokens: number; percent?: number }[] }>;
};

/** Разделы окна разговора в приложении Claude → слои «Мой Claude». «Messages» — сам разговор, в начало не входит. */
const CATEGORY_LAYER: Record<string, MyPart['layer'] | 'files'> = {
  'system prompt': 'base',
  'system tools': 'base',
  'custom agents': 'base',
  'mcp tools': 'mcp',
  skills: 'skills',
  'memory files': 'files',
};

/** Растянуть части так, чтобы каждый слой совпал с точной цифрой приложения. Файлы правил и память — один раздел у приложения. */
export function fitExact(parts: MyPart[], categories: { name: string; tokens: number }[]) {
  const want = new Map<string, number>();
  for (const c of categories) {
    const l = CATEGORY_LAYER[c.name.trim().toLowerCase()];
    if (l) want.set(l, (want.get(l) ?? 0) + c.tokens);
  }
  if (!want.size) return false;
  const group = (p: MyPart) => (p.layer === 'rules' || p.layer === 'memory' ? 'files' : p.layer);
  for (const [g, tokens] of want) {
    const list = parts.filter((p) => group(p) === g);
    const sum = list.reduce((n, p) => n + p.tokens, 0);
    if (!list.length) continue;
    if (!sum) {
      list[0].tokens = tokens;
      continue;
    }
    scale(list, tokens / sum, tokens);
  }
  return true;
}

/** Подогнать сумму частей под цену первого хода по журналу: остаток — на сам Claude Code, лишнее — срезать поровну. */
export function fitTotal(parts: MyPart[], total: number) {
  const base = parts.find((p) => p.id === 'base');
  const others = parts.filter((p) => p !== base).reduce((n, p) => n + p.tokens, 0);
  if (base && total - others >= base.tokens) base.tokens = total - others;
  else scale(parts, total / Math.max(1, parts.reduce((n, p) => n + p.tokens, 0)), total);
}

/** Умножить части на k и поправить округление, чтобы сумма вышла ровно target. */
function scale(list: MyPart[], k: number, target: number) {
  for (const p of list) p.tokens = Math.round(p.tokens * k);
  const diff = target - list.reduce((n, p) => n + p.tokens, 0);
  if (diff && list.length) [...list].sort((a, b) => b.tokens - a.tokens)[0].tokens += diff;
}

function bump2(m: Map<string, Seen>, key: string, v: Seen) {
  const s = m.get(key);
  if (!s) m.set(key, { ...v });
  else {
    s.n += v.n;
    if (v.at > s.at) s.at = v.at;
  }
}
const latestOf = (a: string | null, b: string | null) => (!a ? b : !b ? a : a > b ? a : b);
function safeDir(d: string) {
  try {
    return fs.readdirSync(d);
  } catch {
    return [];
  }
}
