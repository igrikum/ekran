import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { actions, get, reducedMotion, set, useStore, useT } from '../store';
import type { ClaudePlan, LimitForecast } from '../types';
import { Icon } from './Icon';
import './overlays.css';
import './my-claude.css';

/*
 * «Мой Claude» (пузырь my-claude-one) — одно место про лимиты и про то, из чего состоит Claude. Три части:
 *   Сегодня — сколько лимитов ушло (точные проценты от самого Claude) и сколько из них взял Экран, за 7 дней;
 *   До первого слова — что Claude читает в начале каждого разговора, по слоям;
 *   Что выключить — то, что читается в каждом разговоре, а не пригодилось за месяц.
 * Открывается панелью «Claude сейчас» слева вверху и вырастает из неё. Данные — с этого компьютера, только чтение.
 * Выключатель ничего не меняет сам: кладёт просьбу Claude во «Входящие».
 */

type Part = {
  id: string;
  name: string;
  src?: 'user' | 'project' | 'claudeai' | 'plugin' | 'builtin' | 'app' | 'connector' | 'service' | 'base' | 'rules-user' | 'rules-project' | 'memory' | 'prime' | 'pulse';
  plugin?: string;
  count?: number;
  tools?: number;
  layer: Layer;
  scope: 'account' | 'project';
  tokens: number;
  perMessage?: number;
  lastUsed?: string | null;
  uses?: number;
  canToggle: boolean;
  kind: 'skill' | 'mcp' | 'rules' | 'memory' | 'hook' | 'base';
};
type Layer = 'base' | 'skills' | 'mcp' | 'rules' | 'memory' | 'screen';
type Data = { ok: true; measuredAt: string | null; total: number; parts: Part[]; sessions: number; exact?: { at: string } | null; why?: string };
type Limits = { at: string; files: number; today: { steps: number; pct: number }; week: { steps: number; pct: number; days: number }; byDay?: { day: string; tokens: number; pct: number }[] };

const LAYERS: { id: Layer; ru: string; en: string; color: string }[] = [
  { id: 'base', ru: 'Сам Claude Code', en: 'Claude Code itself', color: '#a2a5b4' },
  { id: 'mcp', ru: 'Подключения', en: 'Connections', color: '#4f9bd9' },
  { id: 'skills', ru: 'Навыки', en: 'Skills', color: '#7b7fd6' },
  { id: 'rules', ru: 'Правила', en: 'Rules', color: '#3fa98f' },
  { id: 'memory', ru: 'Память', en: 'Memory', color: '#c46fae' },
  { id: 'screen', ru: 'Экран', en: 'Ekran', color: '#e0794f' },
];

/** Просьбы, которые уже ушли Claude: выключатель помнит их и после перезагрузки. */
const ASKED_KEY = 'ekran.myClaude.off';
const readAsked = (): Record<string, string> => {
  try {
    return JSON.parse(localStorage.getItem(ASKED_KEY) ?? '{}');
  } catch {
    return {};
  }
};

/** Подключения самого приложения Claude: у них служебные имена, человеку — понятные. */
const APP: Record<string, [string, string]> = {
  Claude_Browser: ['Встроенный браузер', 'Built-in browser'],
  'claude-in-chrome': ['Chrome', 'Chrome'],
  'computer-use': ['Управление компьютером', 'Computer control'],
  Claude_Code_iOS_Simulator: ['Симулятор iPhone', 'iPhone simulator'],
  terminal: ['Терминал', 'Terminal'],
  visualize: ['Рисунки в чате', 'Pictures in chat'],
  'mcp-registry': ['Каталог подключений', 'Connector catalogue'],
  'scheduled-tasks': ['Задачи по расписанию', 'Scheduled tasks'],
  figma: ['Figma', 'Figma'],
  easel: ['Графики', 'Charts'],
};

const DAY = 86_400_000;
const STALE = 30 * DAY;

/* ───── Лимиты: общее для окна и панели «Claude сейчас» ───── */

/** Окна лимитов, которые ещё идут: у прошедшего срок сброса уже позади — там снова 0%. */
export function liveWindows(plan: ClaudePlan | null | undefined, now = Date.now()) {
  return (plan?.windows ?? []).filter((w) => !w.resetsAt || Date.parse(w.resetsAt) > now);
}
/** Окно для полоски на панели: 5 часов, если есть, иначе неделя по всем моделям, иначе самое полное. */
export function mainWindow(plan: ClaudePlan | null | undefined) {
  const list = liveWindows(plan);
  return list.find((w) => w.id === 'five_hour') ?? list.find((w) => w.id === 'week') ?? [...list].sort((a, b) => b.pct - a.pct)[0] ?? null;
}
export function windowName(id: string, ru: boolean) {
  if (id === 'five_hour') return ru ? '5 часов' : '5 hours';
  if (id === 'week') return ru ? 'Неделя' : 'Week';
  if (id.startsWith('week:')) return ru ? `Неделя, ${id.slice(5)}` : `Week, ${id.slice(5)}`;
  if (id === 'spend') return ru ? 'Доплата' : 'Extra usage';
  return id;
}
/** Цвет полоски: спокойно — зелёным, к концу — синим, почти всё — красным (жёлтого нет). */
export const levelOf = (pct: number) => (pct >= 90 ? 'is-high' : pct >= 70 ? 'is-mid' : 'is-low');
export function untilText(iso: string | null, ru: boolean, now = Date.now()) {
  if (!iso) return '';
  const ms = Date.parse(iso) - now;
  if (!(ms > 0)) return '';
  const d = Math.floor(ms / DAY);
  const h = Math.floor((ms % DAY) / 3_600_000);
  const m = Math.max(1, Math.floor((ms % 3_600_000) / 60_000));
  const span = d ? (ru ? `${d} дн. ${h} ч` : `${d}d ${h}h`) : h ? (ru ? `${h} ч ${m} мин` : `${h}h ${m}m`) : ru ? `${m} мин` : `${m}m`;
  return ru ? `сброс через ${span}` : `resets in ${span}`;
}
const GEN_RU = ['воскресенья', 'понедельника', 'вторника', 'среды', 'четверга', 'пятницы', 'субботы'];
const DAY_EN = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
/**
 * Прогноз одной строкой (пузырь find-limit-forecast): «При таком темпе хватит до четверга, 23:00».
 * Сегодня — только время, завтра — «до завтра», дальше — день недели. Хватит до сброса — так и говорим.
 */
export function forecastText(ends: LimitForecast | null | undefined, ru: boolean, now = Date.now()) {
  if (!ends) return '';
  if (ends.enough || !ends.at) return ru ? 'При таком темпе хватит до сброса' : 'At this pace it lasts until the reset';
  const d = new Date(ends.at);
  if (!(+d > now)) return ru ? 'Лимит на исходе' : 'The limit is running out';
  const hm = d.toLocaleTimeString(ru ? 'ru-RU' : 'en-GB', { hour: '2-digit', minute: '2-digit' });
  const day0 = new Date(now);
  day0.setHours(0, 0, 0, 0);
  const days = Math.floor((+d - +day0) / DAY);
  const when = days <= 0 ? hm : days === 1 ? (ru ? `завтра, ${hm}` : `tomorrow, ${hm}`) : ru ? `${GEN_RU[d.getDay()]}, ${hm}` : `${DAY_EN[d.getDay()]}, ${hm}`;
  return ru ? `При таком темпе хватит до ${when}` : `At this pace it lasts until ${when}`;
}
export function agoText(iso: string, ru: boolean, now = Date.now()) {
  const min = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (min < 1) return ru ? 'только что' : 'just now';
  if (min < 60) return ru ? `${min} мин назад` : `${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 48) return ru ? `${h} ч назад` : `${h} h ago`;
  return ru ? `${Math.round(h / 24)} дн. назад` : `${Math.round(h / 24)} days ago`;
}

export function MyClaudeSheet() {
  const t = useT();
  const ru = useStore((s) => s.settings.lang) !== 'en';
  const open = useStore((s) => s.myOpen);
  const plan = useStore((s) => s.data.plan);
  const reduced = useStore(reducedMotion);
  const panel = useRef<HTMLElement>(null);
  const close = () => set({ myOpen: false });
  const [data, setData] = useState<Data | null>(null);
  const [err, setErr] = useState(false);
  const [limits, setLimits] = useState<Limits | null>(null);
  const [asked, setAsked] = useState(readAsked);
  const [layerOpen, setLayerOpen] = useState<Layer | null>(null);
  const [moreOff, setMoreOff] = useState(false);
  // пробное окошко в отчёте (режим снимка) не пишет и не показывает плашек — говорим здесь же, что просьба не ушла
  const [tried, setTried] = useState(false);

  // открыли — свежие цифры (сервер помнит состав минуту, а счёт Экрана — десять)
  useEffect(() => {
    if (!open) return;
    let stale = false;
    let timer = 0;
    setErr(false);
    fetch('/api/my-claude')
      .then((r) => r.json())
      .then((j: Data) => !stale && (j?.ok ? setData(j) : setErr(true)))
      .catch(() => !stale && setErr(true));
    const load = (tries: number) =>
      fetch('/api/limits')
        .then((x) => x.json())
        .then((r: { limits: Limits | null; busy?: boolean }) => {
          if (stale) return;
          setLimits(r.limits);
          if (r.busy && tries > 0) timer = window.setTimeout(() => load(tries - 1), 4000);
        })
        .catch(() => {});
    void load(5);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [open]);

  // нажал мимо — закрылось; потащил граф — нет (как настройки и «Вид»)
  useEffect(() => {
    if (!open) return;
    if (get().settingsOpen || get().viewOpen) set({ settingsOpen: false, viewOpen: false });
    let from: { x: number; y: number } | null = null;
    const inside = (e: Event) => !!panel.current && e.target instanceof Node && panel.current.contains(e.target);
    const onDown = (e: PointerEvent) => {
      from = inside(e) ? null : { x: e.clientX, y: e.clientY };
    };
    const onClick = (e: MouseEvent) => {
      if (inside(e) || (e.target as HTMLElement | null)?.closest?.('[data-my-toggle], .toast')) return;
      if (from && Math.hypot(e.clientX - from.x, e.clientY - from.y) > 6) return;
      close();
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('click', onClick, true);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('click', onClick, true);
    };
  }, [open]);

  // вырастает из панели «Claude сейчас» слева вверху, закрываясь — сворачивается обратно в неё
  const [shown, setShown] = useState(open);
  const [fromW, setFromW] = useState(240);
  useLayoutEffect(() => {
    if (open) {
      setFromW(document.querySelector<HTMLElement>('.chrome-top .brand')?.offsetWidth || 240);
      setShown(true);
      return;
    }
    if (!shown) return;
    const id = window.setTimeout(() => setShown(false), reduced ? 0 : 200);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const parts = data?.parts ?? [];
  const off = (p: Part) => p.canToggle && !!asked[p.id];
  const byLayer = useMemo(() => {
    const m = new Map<Layer, number>();
    for (const p of parts) if (!off(p)) m.set(p.layer, (m.get(p.layer) ?? 0) + p.tokens);
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parts, asked]);
  const now = Date.now();

  if (!shown) return null;

  const tok = (n: number) => (n >= 1000 ? (ru ? `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1).replace('.', ',')} тыс.` : `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}k`) : String(n));
  const pctText = (v: number) => (ru ? String(Math.round(v * 10) / 10).replace('.', ',') : String(Math.round(v * 10) / 10));
  function ago(iso: string) {
    const d = Math.floor((now - Date.parse(iso)) / DAY);
    if (d <= 0) return t('сегодня', 'today');
    if (d === 1) return t('вчера', 'yesterday');
    if (d < 14) return ru ? `${d} ${plural(d, 'день', 'дня', 'дней')} назад` : `${d} days ago`;
    if (d < 60) return ru ? `${Math.round(d / 7)} нед. назад` : `${Math.round(d / 7)} wk ago`;
    return ru ? `${Math.round(d / 30)} мес. назад` : `${Math.round(d / 30)} mo ago`;
  }
  const isStale = (p: Part) => p.canToggle && (!p.lastUsed || now - Date.parse(p.lastUsed) > STALE);
  const when = (p: Part) => {
    if (p.kind === 'rules' || p.kind === 'hook' || p.kind === 'base') return t('в каждом разговоре', 'in every chat');
    if (p.kind === 'memory') return p.lastUsed ? t(`дописана ${ago(p.lastUsed)}`, `updated ${ago(p.lastUsed)}`) : t('в каждом разговоре', 'in every chat');
    if (!p.lastUsed) return p.kind === 'mcp' ? t('ни разу в этом проекте', 'never in this project') : t('ни разу', 'never');
    return t(`пригодился ${ago(p.lastUsed)}`, `used ${ago(p.lastUsed)}`);
  };

  const label = (p: Part) => {
    switch (p.src) {
      case 'base':
        return t('Его инструкции и инструменты', 'Its instructions and tools');
      case 'service':
        return t('Служебное приложения Claude', 'Claude app internals');
      case 'rules-user':
        return t('Твои общие правила', 'Your global rules');
      case 'rules-project':
        return p.name === 'CLAUDE.md' ? t('Правила проекта', 'Project rules') : p.name;
      case 'memory':
        return t('Память проекта', 'Project memory');
      case 'prime':
        return t('Сводка Экрана', 'Ekran summary');
      case 'pulse':
        return t('Подсказка Экрана', 'Ekran hint');
      default:
        if (/^[0-9a-f]{8}-[0-9a-f-]{27}$/.test(p.name)) return t('Подключение claude.ai', 'claude.ai connection');
        return APP[p.name] ? (ru ? APP[p.name][0] : APP[p.name][1]) : p.name;
    }
  };
  const note = (p: Part) => {
    const tools = p.tools ? t(`, инструментов: ${p.tools}`, `, ${p.tools} tools`) : '';
    const here = p.scope === 'project' && p.layer !== 'rules' && p.layer !== 'memory' && p.layer !== 'screen' ? t(', только этот проект', ', this project only') : '';
    switch (p.src) {
      case 'user':
        return t('твой навык', 'your skill');
      case 'project':
        return (p.kind === 'skill' ? t('навык проекта', 'project skill') : t('подключение проекта', 'project connection') + tools) + here;
      case 'claudeai':
        return p.kind === 'skill' ? t('из аккаунта claude.ai', 'from your claude.ai account') : t('подключение claude.ai', 'claude.ai connection') + tools;
      case 'plugin':
        return p.plugin ? t(`плагин ${p.plugin}`, `plugin ${p.plugin}`) : t('плагин', 'plugin');
      case 'builtin':
        return t('встроен в Claude Code', 'built into Claude Code');
      case 'app':
        return t('приложение Claude', 'Claude app') + tools;
      case 'connector':
        return t('подключение', 'connection') + tools;
      case 'service':
        return t('план, окна, другие чаты', 'plan, windows, other chats');
      case 'base':
        return t('встроены, не выключаются', 'built in, always on');
      case 'rules-user':
        return t('для всех проектов', 'for every project');
      case 'rules-project':
        return t('как работать в этом проекте', 'how to work in this project');
      case 'memory':
        return t(`оглавление, заметок: ${p.count ?? 0}`, `index of ${p.count ?? 0} notes`);
      case 'prime':
        return p.count ? t(`задачи, вопросы и твои правила (${p.count})`, `tasks, questions and your ${p.count} rules`) : t('задачи и вопросы', 'tasks and questions');
      case 'pulse':
        return t('на каждое твоё сообщение', 'on each of your messages');
      default:
        return '';
    }
  };
  const what = (p: Part) => (p.kind === 'skill' ? t(`навык «${label(p)}»`, `the “${label(p)}” skill`) : t(`подключение «${label(p)}»`, `the “${label(p)}” connection`));
  const toggle = async (p: Part) => {
    const was = !!asked[p.id];
    if (get().shot) {
      // пробное окошко в отчёте ничего не пишет: показываем, что было бы
      setAsked((a) => toggleKey(a, p.id));
      setTried(true);
      return;
    }
    const text = was
      ? t(`Включи обратно ${what(p)} в моём Claude (из окна «Мой Claude»).`, `Turn ${what(p)} back on in my Claude (from “My Claude”).`)
      : t(
          `Выключи ${what(p)} в моём Claude: он берёт ≈${tok(p.tokens)} токенов в каждом разговоре, ${p.lastUsed ? `последний раз пригодился ${ago(p.lastUsed)}` : 'ни разу не пригодился'} (из окна «Мой Claude»). Ничего не удаляй — только выключи, чтобы можно было включить обратно.`,
          `Turn off ${what(p)} in my Claude: it takes ≈${tok(p.tokens)} tokens in every chat and ${p.lastUsed ? `was last used ${ago(p.lastUsed)}` : 'was never used'} (from “My Claude”). Don’t delete anything — just turn it off so it can come back.`,
        );
    try {
      await actions.say(text);
      const next = toggleKey(asked, p.id);
      localStorage.setItem(ASKED_KEY, JSON.stringify(next));
      setAsked(next);
      set((s) => ({ toast: { text: was ? t('Попросил Claude включить обратно', 'Asked Claude to turn it back on') : t('Попросил Claude выключить — просьба во «Входящих»', 'Asked Claude to turn it off — it’s in the Inbox'), undo: false, n: (s.toast?.n ?? 0) + 1 } }));
    } catch {
      set((s) => ({ toast: { text: t('Просьба не ушла — Экран не ответил', 'Not sent — Ekran did not answer'), undo: false, n: (s.toast?.n ?? 0) + 1 } }));
    }
  };

  const row = (p: Part) => {
    const isOff = off(p);
    const body = (
      <>
        <span className="sr-text">
          <span className="sr-label">{label(p)}</span>
          <span className="sr-hint" title={note(p)}>
            <span className={isStale(p) ? 'my-old' : undefined}>{when(p)}</span>
            {note(p) ? `, ${note(p)}` : ''}
          </span>
        </span>
        <em className="my-tok">{p.perMessage ? t(`+${tok(p.perMessage)} на сообщ.`, `+${tok(p.perMessage)}/msg`) : tok(p.tokens)}</em>
      </>
    );
    return p.canToggle ? (
      <button key={p.id} className={`sr sr-switch my-row${isOff ? ' is-off' : ' on'}`} role="switch" aria-checked={!isOff} title={isOff ? t('Попросил Claude выключить. Нажми — попросить включить обратно', 'Asked Claude to turn it off. Click to ask to turn it back on') : t('Выключить: попросить Claude', 'Turn off: ask Claude')} onClick={() => void toggle(p)}>
        {body}
        <i className="vp-switch" />
      </button>
    ) : (
      <div key={p.id} className="sr my-row is-fixed" title={t('Это не выключается', 'This can’t be turned off')}>
        {body}
        <i className="my-fixed" aria-hidden="true" />
      </div>
    );
  };

  /* Сегодня */
  const wins = liveWindows(plan, now);
  const days = lastDays(limits?.byDay ?? [], limits?.week.days ?? 7, now);
  const maxDay = Math.max(1, ...days.map((d) => d.tokens));

  /* До первого слова */
  const total = parts.filter((p) => !off(p)).reduce((n, p) => n + p.tokens, 0);
  const perMsg = parts.reduce((n, p) => n + (p.perMessage ?? 0), 0);

  /* Что выключить */
  const candidates = parts.filter((p) => isStale(p)).sort((a, b) => b.tokens - a.tokens);
  const canSave = candidates.filter((p) => !off(p)).reduce((n, p) => n + p.tokens, 0);
  const saved = parts.filter(off).reduce((n, p) => n + p.tokens, 0);
  const shownOff = moreOff || candidates.length <= 7 ? candidates : candidates.slice(0, 5);

  return (
    <section ref={panel} className={`set-panel my-panel glass${open ? '' : ' is-closing'}`} style={{ ['--from-w' as string]: `${fromW}px` }} role="dialog" aria-label={t('Мой Claude', 'My Claude')}>
      <header>
        <h2>{t('Мой Claude', 'My Claude')}</h2>
        <button className="tool sheet-close" onClick={close} title="Esc" aria-label={t('Закрыть', 'Close')}>
          <Icon name="close" />
        </button>
      </header>

      {/* ── Сегодня ── */}
      <div className="my-sec">
        <div className="my-h">
          <Icon name="clock" size={15} />
          <span>{t('Сегодня', 'Today')}</span>
          {plan?.name ? <em>{plan.name}</em> : null}
        </div>
        {wins.length ? (
          <div className="my-wins">
            {wins.map((w) => (
              <div key={w.id} className={`my-win ${levelOf(w.pct)}`}>
                <div className="my-win-top">
                  <span>{windowName(w.id, ru)}</span>
                  <b>{Math.round(w.pct)}%</b>
                </div>
                <div className="my-meter" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(w.pct)} aria-label={windowName(w.id, ru)}>
                  <i style={{ width: `${Math.min(100, Math.max(0, w.pct))}%` }} />
                </div>
                <small>{untilText(w.resetsAt, ru, now)}</small>
                {w.ends ? <small className={`my-fc${w.ends.enough ? '' : ' is-short'}`} title={w.ends.by === 'recent' ? t('По темпу последних часов', 'By the pace of the last hours') : t('По среднему с начала окна', 'By the average since the window began')}>{forecastText(w.ends, ru, now)}</small> : null}
              </div>
            ))}
          </div>
        ) : (
          <p className="my-note">{t('Точные проценты лимитов принесёт Claude в начале следующего разговора.', 'Claude will bring the exact limit percentages at the start of the next chat.')}</p>
        )}
        {limits && limits.files > 0 ? (
          <div className="my-ek">
            <div className="my-days" role="img" aria-label={t('Расход по дням, оранжевым — доля Экрана', 'Use by day, orange is Ekran’s share')}>
              {days.map((d) => (
                <span key={d.day} className={d.today ? 'is-today' : undefined} title={`${d.label}: ${tok(d.tokens)}${d.tokens ? t(`, Экран ${pctText(d.pct)}%`, `, Ekran ${pctText(d.pct)}%`) : ''}`}>
                  <i style={{ height: `${d.tokens ? Math.max(6, (d.tokens / maxDay) * 100) : 0}%` }}>
                    <b style={{ height: `${Math.min(100, d.pct)}%` }} />
                  </i>
                  <small>{d.short}</small>
                </span>
              ))}
            </div>
            <div className="my-ek-text">
              <b>{limits.today.steps ? t(`Экран взял ${pctText(limits.today.pct)}%`, `Ekran took ${pctText(limits.today.pct)}%`) : t('Сегодня разговоров не было', 'No chats today')}</b>
              {limits.today.steps ? <span>{t('сегодняшних лимитов этого проекта', 'of today’s limits in this project')}</span> : null}
              <span>{t(`за ${limits.week.days} дней — ${pctText(limits.week.pct)}%`, `last ${limits.week.days} days: ${pctText(limits.week.pct)}%`)}</span>
            </div>
          </div>
        ) : null}
      </div>

      {/* ── До первого слова ── */}
      <div className="my-sec">
        <div className="my-h">
          <Icon name="layers" size={15} />
          <span>{t('До первого слова', 'Before your first word')}</span>
          {data ? <em>{(data.exact ? '' : '≈') + tok(total)}</em> : null}
        </div>
        {err && <p className="my-note">{t('Не получилось прочитать настройки Claude на этом компьютере.', 'Could not read Claude’s settings on this computer.')}</p>}
        {!data && !err && <p className="my-note">{t('Читаю журналы Claude…', 'Reading Claude’s logs…')}</p>}
        {data && (
          <>
            <p className="my-note">
              {t('Столько токенов Claude читает в начале каждого разговора, ещё до твоего первого слова.', 'This many tokens Claude reads at the start of every chat, before your first word.')}
              {perMsg > 0 && t(` И ещё ≈${tok(perMsg)} на каждое сообщение.`, ` Plus ≈${tok(perMsg)} per message.`)}
            </p>
            <div className="my-bar" role="img" aria-label={t('Из чего состоит начало разговора', 'What the start of a chat is made of')}>
              {LAYERS.map((l) => {
                const v = byLayer.get(l.id) ?? 0;
                return v > 0 ? <i key={l.id} className={layerOpen && layerOpen !== l.id ? 'is-dim' : undefined} style={{ flexGrow: v, background: l.color }} title={`${ru ? l.ru : l.en}: ${tok(v)}`} /> : null;
              })}
              {saved > 0 && <i className="my-bar-off" style={{ flexGrow: saved }} title={t(`попросил выключить: ${tok(saved)}`, `asked to turn off: ${tok(saved)}`)} />}
            </div>
            <div className="my-layers">
              {LAYERS.map((l) => {
                const list = parts.filter((p) => p.layer === l.id).sort((a, b) => b.tokens + (b.perMessage ?? 0) - (a.tokens + (a.perMessage ?? 0)));
                const v = byLayer.get(l.id) ?? 0;
                if (!list.length) return null;
                const isOpen = layerOpen === l.id;
                return (
                  <div key={l.id} className={`my-layer${isOpen ? ' is-open' : ''}`}>
                    <button className="my-layer-head" aria-expanded={isOpen} onClick={() => setLayerOpen(isOpen ? null : l.id)}>
                      <i style={{ background: l.color }} />
                      <span>{ru ? l.ru : l.en}</span>
                      {list.length > 1 && <small>{list.length}</small>}
                      <em>{tok(v)}</em>
                      <Icon name="down" size={13} stroke={2} />
                    </button>
                    {isOpen && <div className="sgrp-card my-items">{list.map(row)}</div>}
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>

      {/* ── Что выключить ── */}
      {data && (
        <div className="my-sec">
          <div className="my-h">
            <Icon name="power" size={15} />
            <span>{t('Что выключить', 'What to turn off')}</span>
            {canSave > 0 ? <em className="is-save">−{tok(canSave)}</em> : null}
          </div>
          {candidates.length ? (
            <>
              <p className="my-note">{t('Читается в каждом разговоре, а за месяц не пригодилось. Выключатель просит Claude, ничего не удаляется.', 'Read in every chat, but not used for a month. The switch asks Claude; nothing is deleted.')}</p>
              {tried && <p className="my-tried">{t('Это пробное окошко: просьба Claude не ушла. В настоящем Экране выключатель кладёт её во «Входящие».', 'This is a preview: nothing was sent. In the real Ekran the switch puts a request in the Inbox.')}</p>}
              <div className="sgrp-card">
                {shownOff.map(row)}
                {shownOff.length < candidates.length && (
                  <button className="sr sr-nav my-more" onClick={() => setMoreOff(true)}>
                    <span className="sr-label">{t(`Ещё ${candidates.length - shownOff.length}`, `${candidates.length - shownOff.length} more`)}</span>
                    <Icon name="down" size={14} stroke={2} />
                  </button>
                )}
              </div>
            </>
          ) : (
            <p className="my-note">{t('Всё, что подключено, пригодилось за последний месяц.', 'Everything connected was used in the last month.')}</p>
          )}
        </div>
      )}

      <footer className="set-about">
        {plan ? <span>{t(`Проценты лимитов — от ${plan.source === 'cli' ? 'Claude Code в терминале' : 'приложения Claude'}, ${agoText(plan.at, true, now)}.`, `Limit percentages from ${plan.source === 'cli' ? 'Claude Code in the terminal' : 'the Claude app'}, ${agoText(plan.at, false, now)}.`)}</span> : null}
        {data?.exact ? (
          <span>{t(`Итог по слоям — точный, от приложения Claude, ${agoText(data.exact.at, true, now)}. Внутри слоя — оценка по длине описания.`, `Layer totals are exact, from the Claude app, ${agoText(data.exact.at, false, now)}. Items inside a layer are estimated from their length.`)}</span>
        ) : data?.measuredAt ? (
          <span>{t(`Итог — по первому ходу разговора от ${new Date(data.measuredAt).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })}. Части — оценка по длине описания.`, `Total from the first turn of the chat of ${new Date(data.measuredAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}. Parts are estimated from their length.`)}</span>
        ) : null}
        <span>{t('Всё читается на этом компьютере, наружу ничего не уходит.', 'Everything is read on this computer; nothing leaves it.')}</span>
      </footer>
    </section>
  );
}

/** Последние дни, включая те, где разговоров не было: столбик нулевой высоты, а не дыра в ряду. */
function lastDays(byDay: { day: string; tokens: number; pct: number }[], n: number, now: number) {
  const out: { day: string; tokens: number; pct: number; short: string; label: string; today: boolean }[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(now - i * DAY);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const hit = byDay.find((x) => x.day === key);
    const ru = document.documentElement.lang !== 'en';
    out.push({
      day: key,
      tokens: hit?.tokens ?? 0,
      pct: hit?.pct ?? 0,
      short: d.toLocaleDateString(ru ? 'ru-RU' : 'en-GB', { weekday: 'short' }).slice(0, 2),
      label: d.toLocaleDateString(ru ? 'ru-RU' : 'en-GB', { day: 'numeric', month: 'long' }),
      today: i === 0,
    });
  }
  return out;
}

function toggleKey(a: Record<string, string>, id: string) {
  const next = { ...a };
  if (next[id]) delete next[id];
  else next[id] = new Date().toISOString();
  return next;
}

function plural(n: number, one: string, few: string, many: string) {
  const m10 = n % 10;
  const m100 = n % 100;
  return m10 === 1 && m100 !== 11 ? one : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? few : many;
}
