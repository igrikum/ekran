/**
 * Точные цифры Claude для окна «Мой Claude» (пузырь my-claude-one): сколько процентов лимитов ушло и из чего
 * на деле состоит начало разговора. Прикидки по длине текста здесь нет — только то, что Claude сам говорит о себе.
 *
 * Откуда берутся:
 *   — приложение Claude (вкладка Code): инструмент get_usage отдаёт проценты лимитов (5 часов, неделя, неделя по модели)
 *     и состав окна разговора по частям. Экран сам его вызвать не может — его вызывает Claude и передаёт ответ
 *     командой `screen claude-usage -` (сводка в начале разговора напоминает, когда цифры устарели);
 *   — Claude Code в терминале: данные строки состояния (rate_limits, https://code.claude.com/docs/en/statusline).
 *     Их принимает screen/tools/statusline.mjs, если пользователь включил её командой `screen statusline on`.
 *
 * Лимиты — на весь аккаунт, поэтому файл один на компьютер: ~/.ekran/claude-usage.json. Состав окна — по проекту.
 * Без внешних пакетов: только node.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const usageFile = (home = process.env.HOME || os.homedir()) => path.join(home, '.ekran', 'claude-usage.json');

export function readUsage(home) {
  try {
    const v = JSON.parse(fs.readFileSync(usageFile(home), 'utf8'));
    return v && typeof v === 'object' ? v : null;
  } catch {
    return null;
  }
}

/** Цифры старше этого — просим Claude принести свежие (на каждом сообщении); старше FADE_MIN — окно показывает их бледными. */
export const ASK_MIN = 15;
export const FADE_MIN = 30;

/** Сколько часов назад цифры лимитов обновлялись (нет цифр — бесконечность). */
export function usageAge(home) {
  const u = readUsage(home);
  const at = Date.parse(u?.planAt ?? '');
  return Number.isFinite(at) ? (Date.now() - at) / 3_600_000 : Infinity;
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && Number.isFinite(+v) ? +v : null);
const iso = (v) => {
  if (v == null || v === '') return null;
  // строка состояния отдаёт секунды от 1970 года, приложение — дату строкой
  const t = typeof v === 'number' ? (v < 1e12 ? v * 1000 : v) : Date.parse(String(v));
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
};

/** Окно лимитов → постоянный ключ: five_hour, week, week:<модель>, spend. Подпись для людей строит страница. */
export function windowId(label) {
  const l = String(label ?? '').toLowerCase();
  if (/spend|extra/.test(l)) return 'spend';
  if (/five|5[\s-]*h|session|сесси|5 час/.test(l)) return 'five_hour';
  if (/week|seven|7[\s-]*d|недел/.test(l)) {
    const m = /[·:|-]\s*([^·:|]+)$/.exec(String(label ?? ''));
    const model = m ? m[1].trim() : '';
    return !model || /all|все/i.test(model) ? 'week' : `week:${model}`;
  }
  return l.replace(/[^a-z0-9:]+/g, '_') || 'other';
}

/**
 * Разобрать то, что пришло: ответ get_usage приложения Claude или данные строки состояния Claude Code.
 * Возвращает { source, plan?, context? } — только то, что в ответе действительно есть.
 */
export function parseUsage(input) {
  const j = typeof input === 'string' ? JSON.parse(input) : input;
  if (!j || typeof j !== 'object') throw new Error('пусто');
  const out = {};
  // приложение Claude: { plan: { status, plan, windows: [{ label, percentUsed, resetsAt }] }, context: { categories: [...] } }
  if (j.plan && typeof j.plan === 'object') {
    out.source = 'app';
    if (j.plan.status === 'ok' && Array.isArray(j.plan.windows)) {
      out.plan = {
        name: typeof j.plan.plan === 'string' ? j.plan.plan : null,
        windows: j.plan.windows
          .map((w) => ({ id: windowId(w?.label), label: String(w?.label ?? ''), pct: num(w?.percentUsed), resetsAt: iso(w?.resetsAt) }))
          .filter((w) => w.pct != null),
      };
      if (j.plan.extraUsage?.enabled && num(j.plan.extraUsage.percentUsed) != null) out.plan.windows.push({ id: 'spend', label: 'extra', pct: num(j.plan.extraUsage.percentUsed), resetsAt: null });
    } else if (j.plan.status) out.planStatus = String(j.plan.status);
    // окно разговора — целиком, как его показывает приложение: занято, размер, процент, где начнётся сжатие, части с процентами
    const c = j.context;
    if (c && c.status === 'ok' && Array.isArray(c.categories))
      out.context = {
        used: num(c.tokensUsed),
        window: num(c.contextWindow),
        pct: num(c.percentUsed),
        compactAt: num(c.autoCompactsAtPercent),
        categories: c.categories
          .map((x) => ({ name: String(x?.name ?? ''), tokens: num(x?.tokens) ?? 0, ...(num(x?.percent) != null ? { percent: num(x.percent) } : {}) }))
          .filter((x) => x.name),
      };
    return out;
  }
  // строка состояния Claude Code: { rate_limits: { five_hour: { used_percentage, resets_at }, seven_day: {…}, spend_limit: {…} } }
  if (j.rate_limits || j.session_id || j.context_window) {
    out.source = 'cli';
    const r = j.rate_limits ?? {};
    const win = [];
    const add = (id, label, w) => w && num(w.used_percentage) != null && win.push({ id, label, pct: num(w.used_percentage), resetsAt: iso(w.resets_at) });
    add('five_hour', 'five_hour', r.five_hour);
    add('week', 'seven_day', r.seven_day);
    add('spend', 'spend_limit', r.spend_limit);
    if (win.length) out.plan = { name: null, windows: win };
    return out;
  }
  throw new Error('не похоже ни на ответ get_usage, ни на данные строки состояния');
}

/**
 * Записать свежие цифры. Лимиты заменяются целиком (они на весь аккаунт), состав окна — для своего проекта.
 * Пишется во временный файл и переименовывается: страница не прочтёт половину.
 */
export function saveUsage(input, { project, home } = {}) {
  const got = parseUsage(input);
  const hasPlan = !!got.plan?.windows?.length;
  const hasCtx = !!got.context?.categories?.length && !!project;
  if (!hasPlan && !hasCtx) return { saved: false, got };
  const prev = readUsage(home) ?? {};
  const at = new Date().toISOString();
  const next = { ...prev };
  if (hasPlan) Object.assign(next, { plan: got.plan, planAt: at, planSource: got.source, hist: addHist(prev.hist, got.plan.windows, at) });
  if (hasCtx) next.context = { ...(prev.context ?? {}), [path.resolve(project)]: { ...got.context, at } };
  const file = usageFile(home);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2));
  fs.renameSync(tmp, file);
  return { saved: true, got };
}

/* ───── Прогноз: «при таком темпе хватит до четверга» (пузырь find-limit-forecast) ───── */

const HOUR = 3_600_000;
/** Длина окна лимита: 5 часов или неделя. Остальные (доплата) не прогнозируем. */
export const windowSpan = (id) => (id === 'five_hour' ? 5 * HOUR : id === 'week' || String(id).startsWith('week:') ? 7 * 24 * HOUR : null);

/**
 * История процентов: каждый раз, когда Claude приносит цифры, к окну добавляется точка [когда, сколько %, когда сброс].
 * Держим 8 дней и не больше 400 точек на окно: файл маленький, а темпа за неделю хватает.
 */
export function addHist(prev, windows, at) {
  const out = {};
  const t = Date.parse(at);
  for (const [id, pts] of Object.entries(prev && typeof prev === 'object' ? prev : {})) {
    const keep = (Array.isArray(pts) ? pts : []).filter((p) => Array.isArray(p) && t - Date.parse(p[0]) < 8 * 24 * HOUR);
    if (keep.length) out[id] = keep;
  }
  for (const w of windows ?? []) {
    if (!w?.resetsAt || !windowSpan(w.id) || !Number.isFinite(w.pct)) continue;
    const list = (out[w.id] ??= []);
    const last = list[list.length - 1];
    // те же цифры через пару минут — новая точка ничего не добавит
    if (last && last[1] === w.pct && last[2] === w.resetsAt && t - Date.parse(last[0]) < 30 * 60_000) continue;
    list.push([at, w.pct, w.resetsAt]);
    if (list.length > 400) list.splice(0, list.length - 400);
  }
  return out;
}

/**
 * Когда кончится окно лимита при нынешнем темпе.
 * Темп — по точкам истории за последние сутки (у пятичасового окна — за последний час), если они охватывают
 * хотя бы треть этого срока; иначе — средний с начала окна (сколько ушло ÷ сколько прошло). Нужна только одна точка.
 * Возвращает { at, enough, by } или null: at — когда дойдёт до 100% (null, если хватит до сброса),
 * enough — хватит до сброса, by — 'recent' (по свежему темпу) или 'average' (по среднему с начала окна).
 */
export function forecast(w, { at, hist } = {}) {
  const span = windowSpan(w?.id);
  const reset = Date.parse(w?.resetsAt ?? '');
  const t = Date.parse(at ?? '');
  if (!span || !Number.isFinite(reset) || !Number.isFinite(t) || !Number.isFinite(w.pct) || w.pct >= 100 || t >= reset) return null;
  const start = reset - span;
  let rate = null;
  let by = 'average';
  const look = span === 5 * HOUR ? HOUR : 24 * HOUR;
  const pts = (Array.isArray(hist?.[w.id]) ? hist[w.id] : [])
    .filter((p) => Array.isArray(p) && Math.abs(Date.parse(p[2]) - reset) < 5 * 60_000 && Date.parse(p[0]) >= start && Date.parse(p[0]) < t && t - Date.parse(p[0]) <= look)
    .sort((a, b) => Date.parse(a[0]) - Date.parse(b[0]));
  if (pts.length && t - Date.parse(pts[0][0]) >= look / 3) {
    rate = (w.pct - pts[0][1]) / (t - Date.parse(pts[0][0]));
    by = 'recent';
  } else if (t - start >= span / 40) rate = w.pct / (t - start);
  if (rate == null) return null;
  if (!(rate > 0)) return { at: null, enough: true, by };
  const end = t + (100 - w.pct) / rate;
  return end >= reset ? { at: null, enough: true, by } : { at: new Date(end).toISOString(), enough: false, by };
}
