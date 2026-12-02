import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { actions, get, resolvedTheme, set, useStore, useT } from '../store';
import type { Bubble, Status } from '../types';
import { byTopic, groupOf, groupsOf, plural, upload } from '../lib';
import { Icon } from './Icon';
import { MicButton } from './MicButton';
import { Persona } from './Persona';
import { StatusGlyph, STATUS_META } from './status';
import './askbar.css';
import { useDraft } from '../draft';

/*
 * Строка внизу по центру: попросить Claude, найти пузырь, выполнить команду — в одном месте, на любом виде.
 * В покое она узкая: значок Входящих с цифрой неразобранного, значок Медиа (окно всех картинок, видео и файлов), серая надпись и микрофон. Нажал или ⌘K, «/» — строка шире,
 * над ней растёт панель: похожие пузыри, команды, а внизу — что сделает Enter. Enter — новая просьба (ложится во «Входящие»,
 * как сообщение из чата); стрелкой вверх выбрал пузырь — слова уходят в него комментарием.
 * После отправки строка сама говорит, что с просьбой: Claude разбирает, ждёт Claude или какие пузыри получились.
 * Окна поиска поверх экрана больше нет: его работа здесь.
 */

/** kbd — клавиша, которой то же самое делается без строки (подсказка справа); also — другие слова, по которым команда находится. */
type Cmd = { key: string; title: string; icon?: string; status?: Status; hue?: number; kbd?: string; also?: string[]; run: () => void };
type Sel = { kind: 'bubble'; i: number } | { kind: 'cmd'; i: number } | null;

/** Слова, по которым похожесть не ищем: они есть почти в любой просьбе. */
const STOP = new Set(['чтобы', 'хочу', 'надо', 'нужно', 'можно', 'сделай', 'сделать', 'когда', 'который', 'которые', 'было', 'если', 'этот', 'этого', 'того', 'тоже', 'только', 'просто', 'очень', 'пожалуйста', 'давай', 'есть', 'будет', 'where', 'that', 'this', 'with', 'what', 'want', 'make', 'should', 'please']);
const norm = (s: string) => s.toLowerCase().replace(/ё/g, 'е');
/** Грубая основа слова: первые пять букв — «микрофона», «микрофоном» и «микрофон» совпадут. */
const stems = (s: string) => [...new Set(norm(s).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3 && !STOP.has(w)).map((w) => w.slice(0, 5)))];

export function AskBar() {
  const t = useT();
  const lang = useStore((s) => s.settings.lang);
  const view = useStore((s) => s.view);
  const pics = useStore((s) => s.pics);
  const side = useStore((s) => s.side);
  const report = useStore((s) => !!s.open);
  // Галерея — окно из этой строки (решение 262): строка остаётся на месте, кнопка подсвечена
  const overlay = useStore((s) => s.morning !== 'off');
  const active = useStore((s) => s.spotlight);
  const shot = useStore((s) => s.shot);
  const graph = useStore((s) => s.data.graph);
  const reports = useStore((s) => s.data.reports);
  const messages = useStore((s) => s.data.messages);
  const alive = useStore((s) => !!s.data.watch?.alive);
  const cats = useStore((s) => s.cats);
  const statuses = useStore((s) => s.statuses);
  const range = useStore((s) => s.range);
  const pending = useMemo(() => messages.filter((m) => !m.noBubble && !(m.fragments?.length ?? 0)).length, [messages]);
  const ideasN = useMemo(() => (graph?.bubbles ?? []).filter((b) => b.status === 'idea' && !b.archived).length, [graph]);
  // «+N» у лампочки — только идеи, появившиеся после прошлого захода в окно Идей (решение 299)
  const ideasSeen = useStore((s) => s.ideasSeen);
  const ideasNew = useMemo(() => (graph?.bubbles ?? []).filter((b) => b.status === 'idea' && !b.archived && +new Date(b.createdAt) > ideasSeen).length, [graph, ideasSeen]);

  // строка внизу помнит недописанное (решение 242): ушёл в отчёт, перезагрузил — текст на месте
  const [q, setQ] = useDraft('ask', '');
  const [sel, setSel] = useState<Sel>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<{ id: string; at: number } | null>(null);
  const [, tick] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);

  // Ширина: в покое 440 px (Входящие, Медиа, Идеи, поле, скрепка, микрофон — полю нужно место, решение 300), при наборе — до 600, но всегда между Изнанкой слева и часами справа (строка стоит по центру).
  const [room, setRoom] = useState({ rest: 440, wide: 600 });
  useLayoutEffect(() => {
    const fit = () => {
      const W = window.innerWidth;
      const mid = W / 2;
      const left = document.querySelector('.chrome-left')?.getBoundingClientRect();
      const right = document.querySelector('.timewrap')?.getBoundingClientRect();
      const half = Math.min(mid - (left && left.width ? left.right : 0) - 12, (right && right.width ? right.left : W) - mid - 12, mid - 14);
      const max = Math.max(160, Math.floor(half * 2));
      setRoom({ rest: Math.min(440, max), wide: Math.min(600, max) });
    };
    fit();
    const id = window.setTimeout(fit, 400); // Изнанка меняет подпись при переходе — меряем ещё раз
    window.addEventListener('resize', fit);
    return () => {
      clearTimeout(id);
      window.removeEventListener('resize', fit);
    };
  }, [view, side, lang]);

  // ⌘K, «/» и щелчок ставят курсор в строку; Esc, щелчок мимо и открытый отчёт — убирают
  useEffect(() => {
    if (active) {
      if (document.activeElement !== input.current) input.current?.focus({ preventScroll: true });
    } else if (document.activeElement === input.current) input.current?.blur();
  }, [active]);
  useEffect(() => {
    if (report && get().spotlight) set({ spotlight: false });
  }, [report]);
  useEffect(() => setSel(null), [q]);

  /* ───────── что с отправленной просьбой ───────── */
  const msg = sent ? messages.find((m) => m.id === sent.id) : undefined;
  const msgPending = !!msg && !msg.noBubble && !(msg.fragments?.length ?? 0);
  const made = useMemo(() => {
    if (!msg || !graph) return [] as Bubble[];
    const ids = [...new Set((msg.fragments ?? []).map((f) => f.bubble))];
    return ids.map((id) => graph.bubbles.find((b) => b.id === id)).filter(Boolean) as Bubble[];
  }, [msg, graph]);
  useEffect(() => {
    if (!sent) return;
    // просьбу отменили или она пропала из данных — строке больше нечего говорить
    if (!msg && Date.now() - sent.at > 6000) return void setSent(null);
    // разобрана — итог висит 15 секунд; не взята, а Claude не запущен, — полторы минуты: дальше она видна цифрой у Входящих
    const left = msgPending ? (alive ? Infinity : 90000) : 15000;
    if (left === Infinity) return;
    const since = msgPending ? sent.at : Date.now();
    const id = window.setTimeout(() => setSent(null), Math.max(0, since + left - Date.now()));
    return () => clearTimeout(id);
  }, [sent, msg, msgPending, alive]);
  useEffect(() => {
    // строка «ждёт Claude» сама сменится на «разбирает», когда сторож оживёт: данные приходят раз в несколько секунд
    if (!sent) return;
    const id = window.setInterval(() => tick((n) => n + 1), 5000);
    return () => clearInterval(id);
  }, [sent]);

  /* ───────── похожие пузыри и команды ───────── */
  const needle = norm(q.trim());
  const similar = useMemo<Bubble[]>(() => {
    if (!graph) return [];
    if (!needle) {
      if (!active) return [];
      // пусто — недавние пузыри этой стороны
      return graph.bubbles
        .filter((b) => (side === 'back') === !!b.archived && b.status !== 'idea')
        .sort((a, b) => +new Date(b.updatedAt) - +new Date(a.updatedAt))
        .slice(0, 5);
    }
    const words = stems(needle);
    return graph.bubbles
      .map((b) => {
        const r = reports[b.id];
        const title = norm(b.title);
        const rest = norm([b.summary, b.quote ?? '', r?.tldr ?? '', b.sub ?? ''].join(' '));
        let score = title.includes(needle) ? 12 : rest.includes(needle) ? 6 : 0;
        for (const w of words) score += title.includes(w) ? 3 : rest.includes(w) ? 1 : 0;
        if (b.archived) score -= 1.5;
        return { b, score };
      })
      .filter((x) => x.score >= (words.length > 2 ? 3 : 1))
      .sort((a, b) => b.score - a.score || +new Date(b.b.updatedAt) - +new Date(a.b.updatedAt))
      .slice(0, 5)
      .map((x) => x.b);
  }, [graph, reports, needle, active, side]);

  const goBubble = (b: Bubble) => {
    setQ('');
    set({ spotlight: false });
    const to = b.archived ? 'back' : 'front';
    if (get().side !== to) {
      actions.flipTo(to);
      window.setTimeout(() => {
        actions.fly('bubble', b.id);
        actions.openBubble(b.id);
      }, 1000);
    } else {
      set({ view: 'graph' });
      actions.fly('bubble', b.id);
      actions.openBubble(b.id);
    }
  };

  const cmds = useMemo<Cmd[]>(() => {
    if (!graph || !needle) return [];
    const s = get();
    const done = () => {
      setQ('');
      set({ spotlight: false });
    };
    const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
    const hit = (label: string) => {
      const l = norm(label);
      if (needle.length < 2) return false;
      if (l.includes(needle)) return true;
      const words = l.split(/\s+/);
      return needle.split(/\s+/).every((w) => w.length >= 2 && words.some((x) => x.startsWith(w.slice(0, Math.max(2, Math.min(w.length, 4))))));
    };
    const out: Cmd[] = [];
    // фильтры: статус, тема, когда менялось
    for (const st of ['waiting', 'working', 'new', 'blocked', 'done'] as Status[]) {
      const label = STATUS_META[st][lang];
      if (!hit(label)) continue;
      const on = statuses.includes(st);
      out.push({ key: `st-${st}`, status: st, title: on ? t(`Снять фильтр «${label}»`, `Clear the “${label}” filter`) : t(`Показать только «${label}»`, `Show only “${label}”`), run: () => (done(), set({ statuses: toggle(statuses, st) })) });
    }
    const topics = byTopic(graph);
    for (const g of groupsOf(graph)) {
      const label = lang === 'en' ? g.titleEn ?? g.title : g.title;
      if (!hit(label)) continue;
      const on = cats.includes(g.id);
      out.push({
        key: `g-${g.id}`,
        hue: g.hue,
        title: on ? t(`Снять фильтр «${label}»`, `Clear the “${label}” filter`) : topics ? t(`Показать только тему «${label}»`, `Show only the topic “${label}”`) : t(`Показать только «${label}»`, `Show only “${label}”`),
        run: () => (done(), set({ cats: toggle(cats, g.id) })),
      });
    }
    for (const r of ['today', 'week'] as const) {
      const label = r === 'today' ? t('Изменилось сегодня', 'Changed today') : t('Изменилось за неделю', 'Changed this week');
      if (!hit(label) && !hit(r === 'today' ? t('сегодня', 'today') : t('неделя', 'week'))) continue;
      out.push({ key: `r-${r}`, icon: 'clock', title: range === r ? t(`Снять фильтр «${label}»`, `Clear “${label}”`) : t(`Показать только: ${label.toLowerCase()}`, `Show only: ${label.toLowerCase()}`), run: () => (done(), set({ range: range === r ? 'all' : r })) });
    }
    const filtered = cats.length + statuses.length + (range !== 'all' ? 1 : 0) > 0;
    if (filtered && (hit(t('фильтр', 'filter')) || hit(t('показать всё', 'show all')) || hit(t('сбросить', 'reset')))) out.push({ key: 'f-reset', icon: 'filter', title: t('Показать всё: снять фильтры', 'Show everything: clear filters'), run: () => (done(), set({ cats: [], statuses: [], range: 'all' })) });
    // прежние команды окна поиска
    const dark = resolvedTheme(s) === 'dark';
    const general: Cmd[] = [
      {
        key: 'c-pics',
        title: t('Медиа проекта', 'Project media'),
        icon: 'media',
        kbd: 'P',
        also: [t('все картинки', 'all pictures'), t('картинки', 'pictures'), t('фото', 'photos'), t('видео', 'videos'), t('снимки', 'images'), t('галерея', 'gallery'), t('изображения', 'images'), t('файлы', 'files'), t('вложения', 'attachments'), t('звук', 'audio')],
        run: () => (done(), set({ pics: true })),
      },
      { key: 'c-new', title: t('Что нового', "What's new"), icon: 'spark', kbd: 'N', run: () => (done(), set({ morning: 'summary' })) },
      { key: 'c-inbox', title: t('Входящие', 'Inbox'), icon: 'inbox', kbd: 'I', run: () => (done(), actions.toggleInbox()) },
      { key: 'c-flip', title: s.side === 'front' ? t('Перевернуть на Изнанку', 'Flip to the Underside') : t('Вернуться на лицевую сторону', 'Back to the front'), icon: 'flip', kbd: 'U', run: () => (done(), actions.flipTo(s.side === 'front' ? 'back' : 'front')) },
      { key: 'c-fit', title: t('Показать весь граф', 'Fit the whole graph'), icon: 'fit', kbd: '0', run: () => (done(), set({ view: 'graph' }), actions.fly('fit')) },
      { key: 'c-theme', title: dark ? t('Светлая тема', 'Light theme') : t('Тёмная тема', 'Dark theme'), icon: dark ? 'sun' : 'moon', run: () => (done(), void actions.settings({ theme: dark ? 'light' : 'dark' })) },
      { key: 'c-time', title: t('Лента времени', 'Timeline'), icon: 'clock', kbd: 'T', run: () => (done(), set({ view: 'graph', timeOpen: true })) },
      { key: 'c-settings', title: t('Настройки', 'Settings'), icon: 'gear', kbd: ',', run: () => (done(), set({ settingsOpen: true })) },
      { key: 'c-help', title: t('Горячие клавиши и жесты', 'Shortcuts and gestures'), icon: 'keyboard', kbd: '?', run: () => (done(), set({ help: true })) },
    ];
    for (const c of general) if (hit(c.title) || c.also?.some(hit)) out.push(c);
    return out.slice(0, 4);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graph, needle, lang, cats, statuses, range]);

  const canSay = q.trim().length >= 3;
  const selBubble = sel?.kind === 'bubble' ? similar[sel.i] : undefined;
  const selCmd = sel?.kind === 'cmd' ? cmds[sel.i] : undefined;
  // порядок для стрелок: сверху вниз — пузыри, потом команды; «ничего не выбрано» — нижняя строка (Enter — новая просьба)
  const order: Sel[] = [...similar.map((_, i) => ({ kind: 'bubble' as const, i })), ...cmds.map((_, i) => ({ kind: 'cmd' as const, i }))];
  const at = sel ? order.findIndex((o) => o?.kind === sel.kind && o.i === sel.i) : order.length;

  // файлы к новой просьбе: грузятся сразу при выборе в media/inbox, в просьбу уходят их пути
  const picker = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useDraft<{ name: string; path?: string; error?: string }[]>('ask-files', []);
  useEffect(() => setFiles((fs) => fs.filter((f) => f.path || f.error)), [setFiles]);
  const attach = (list: File[]) => {
    for (const file of list) {
      setFiles((v) => [...v, { name: file.name }]);
      upload('inbox', file).then(
        (r) => setFiles((v) => v.map((f) => (f.name === file.name && !f.path ? { ...f, path: r.path } : f))),
        (e: Error) => {
          setFiles((v) => v.filter((f) => f.name !== file.name || f.path));
          set((s) => ({ toast: { text: `${file.name}: ${e.message}`, undo: false, n: (s.toast?.n ?? 0) + 1 } }));
        },
      );
    }
    set({ spotlight: true, toast: null });
    window.setTimeout(() => input.current?.focus({ preventScroll: true }), 0);
  };
  const say = async () => {
    const text = q.trim();
    if (!canSay || busy) return;
    if (files.some((f) => !f.path)) {
      set((s) => ({ toast: { text: t('Файл ещё грузится — секунду', 'The file is still uploading — one second'), undo: false, n: (s.toast?.n ?? 0) + 1 } }));
      return;
    }
    setBusy(true);
    try {
      const m = await actions.say(text, files.filter((f) => f.path).map((f) => f.path!));
      setQ('');
      setFiles([]);
      setSent({ id: m.id, at: Date.now() });
      set({ spotlight: false });
    } catch (e) {
      set((s) => ({ toast: { text: (e as Error).message, undo: false, n: (s.toast?.n ?? 0) + 1 } }));
    } finally {
      setBusy(false);
    }
  };
  const comment = async (b: Bubble) => {
    const text = q.trim();
    if (!text || busy) return;
    setBusy(true);
    try {
      set({ spotlight: false });
      await actions.comment(b.id, text);
      setQ('');
    } catch (e) {
      set((s) => ({ toast: { text: (e as Error).message, undo: false, n: (s.toast?.n ?? 0) + 1 } }));
    } finally {
      setBusy(false);
    }
  };
  const enter = (meta: boolean) => {
    if (selBubble) return meta || !q.trim() ? goBubble(selBubble) : void comment(selBubble);
    if (selCmd) return selCmd.run();
    void say();
  };

  if (!graph) return null;
  // плашка «Отменить» стоит над строкой и ей не мешает: строка уходит только под открытый отчёт и сводку
  const away = report || overlay;
  const open = active && !away;
  const filtered = [...statuses.map((s) => STATUS_META[s][lang]), ...cats.map((c) => groupsOf(graph).find((g) => g.id === c)).filter(Boolean).map((g) => (lang === 'en' ? g!.titleEn ?? g!.title : g!.title)), ...(range !== 'all' ? [range === 'today' ? t('сегодня', 'today') : t('за неделю', 'this week')] : [])];
  const showPanel = open && (similar.length > 0 || cmds.length > 0 || canSay || files.length > 0);
  const status = sent && msg && !open && !q ? (msgPending ? (alive ? 'busy' : 'wait') : 'done') : null;
  const name = (b: Bubble) => (b.title.length > 34 ? `${b.title.slice(0, 32)}…` : b.title);

  return (
    <div
      ref={box}
      className={`askbar${open ? ' is-open' : ''}${away ? ' is-away' : ''}`}
      style={{ ['--rest' as string]: `${room.rest}px`, ['--wide' as string]: `${room.wide}px` }}
      aria-hidden={away || undefined}
    >
      {showPanel && (
        <div className="ask-panel glass" role="listbox" aria-label={t('Похожие пузыри и команды', 'Similar bubbles and commands')} onMouseDown={(e) => e.preventDefault()}>
          {files.length > 0 && (
            <div className="ask-sec">
              <label>{t('Прикреплено к просьбе', 'Attached to the request')}</label>
              <div className="ask-chips">
                {files.map((f, i) => (
                  <span key={`${f.name}-${i}`} className={`ask-chip ask-file${f.path ? '' : ' is-loading'}`}>
                    <Icon name="clip" size={13} />
                    <span>{f.name.length > 28 ? `${f.name.slice(0, 26)}…` : f.name}</span>
                    <button onClick={() => setFiles((v) => v.filter((_, j) => j !== i))} title={t('Убрать', 'Remove')} aria-label={t('Убрать файл', 'Remove the file')}>
                      <Icon name="close" size={11} stroke={2.2} />
                    </button>
                  </span>
                ))}
              </div>
            </div>
          )}
          {similar.length > 0 && (
            <div className="ask-sec">
              <label>{needle ? t('Похоже на', 'Looks like') : t('Недавние', 'Recent')}</label>
              <div className="ask-chips">
                {similar.map((b, i) => (
                  <button
                    key={b.id}
                    role="option"
                    aria-selected={sel?.kind === 'bubble' && sel.i === i}
                    className={`ask-chip hue${b.archived ? ' is-back' : ''}`}
                    style={{ ['--h' as string]: groupOf(graph, b)?.hue ?? 265 }}
                    onClick={() => goBubble(b)}
                    title={b.goal ? t(`Шаг цели «${graph.bubbles.find((x) => x.id === b.goal)?.title ?? ''}»`, `A step of the goal “${graph.bubbles.find((x) => x.id === b.goal)?.title ?? ''}”`) : b.archived ? t('На Изнанке', 'On the Underside') : undefined}
                  >
                    <i />
                    <span>{name(b)}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
          {cmds.length > 0 && (
            <div className="ask-sec">
              <label>{t('Команды', 'Commands')}</label>
              {cmds.map((c, i) => (
                <button key={c.key} role="option" aria-selected={sel?.kind === 'cmd' && sel.i === i} className={`ask-cmd${c.hue != null ? ' hue' : ''}`} style={c.hue != null ? { ['--h' as string]: c.hue } : undefined} onClick={c.run}>
                  {c.status ? <StatusGlyph status={c.status} size={15} /> : c.hue != null ? <i className="ask-dot" /> : <Icon name={c.icon ?? 'dots'} size={16} />}
                  <span>{c.title}</span>
                  {sel?.kind === 'cmd' && sel.i === i ? <kbd>↩</kbd> : c.kbd ? <kbd className="ask-key" title={t(`Клавиша ${c.kbd} — то же без строки`, `Key ${c.kbd} does the same`)}>{c.kbd}</kbd> : null}
                </button>
              ))}
            </div>
          )}
          {(canSay || selBubble) && !selCmd && (
            <button className="ask-go" onClick={() => enter(false)} disabled={busy}>
              <Icon name={selBubble && q.trim() ? 'comment' : 'right'} size={16} stroke={2} />
              <span>{selBubble ? (q.trim() ? t(`Дописать в «${name(selBubble)}» комментарием`, `Add to “${name(selBubble)}” as a comment`) : t(`Открыть «${name(selBubble)}»`, `Open “${name(selBubble)}”`)) : t('Отправить Claude как новую просьбу', 'Send to Claude as a new request')}</span>
              {selBubble && q.trim() && <em>{t('открыть ⌘↩', 'open ⌘↩')}</em>}
              <kbd>↩</kbd>
            </button>
          )}
          {!canSay && !selBubble && !selCmd && needle && <p className="ask-hint">{t('↑ — выбрать пузырь или команду', '↑ — pick a bubble or a command')}</p>}
        </div>
      )}
      <div
        className="ask-field glass"
        onMouseDown={(e) => {
          // нажал по строке мимо кнопок — курсор в поле
          if (!(e.target as HTMLElement).closest('button, input')) {
            e.preventDefault();
            set({ spotlight: true, toast: null });
          }
        }}
      >
        <button className={`ask-inbox${view === 'inbox' ? ' on' : ''}`} onClick={() => actions.toggleInbox()} title={pending > 0 ? t(`Входящие: ${pending} ${pending === 1 ? 'сообщение ждёт' : pending < 5 ? 'сообщения ждут' : 'сообщений ждут'}, пока Claude разберёт их на задачи. Цифра уйдёт сама  I`, `Inbox: ${pending} message${pending === 1 ? '' : 's'} waiting for Claude to sort into tasks. The number clears by itself  I`) : t('Входящие: твои сообщения дословно  I', 'Inbox: your messages verbatim  I')} aria-label={t('Входящие', 'Inbox')}>
          <Icon name="inbox" size={18} />
          {pending > 0 && <i className="ask-badge">{pending > 99 ? '99+' : pending}</i>}
        </button>
        {/* Галерея — окно, как Входящие (решение 249): открывается отсюда, наверху её больше нет */}
        <button className={`ask-inbox${pics ? ' on' : ''}`} aria-pressed={pics} onClick={() => (pics ? set({ pics: false }) : actions.openPics())} title={t('Галерея проекта: картинки, видео, файлы  P', 'Project gallery: pictures, videos, files  P')} aria-label={t('Галерея', 'Gallery')}>
          <Icon name="media" size={17} />
        </button>
        {/* Идеи — лампочка рядом с Входящими (решение 295): отсюда ставят новое, отсюда же и идеи */}
        <button className={`ask-inbox${view === 'ideas' ? ' on' : ''}`} aria-pressed={view === 'ideas'} onClick={() => actions.toggleIdeas()} title={ideasNew > 0 ? t(`Идеи: ${ideasN}, новых ${ideasNew}  K`, `Ideas: ${ideasN}, ${ideasNew} new  K`) : t(`Идеи: ${ideasN}  K`, `Ideas: ${ideasN}  K`)} aria-label={t('Идеи', 'Ideas')}>
          <Icon name="bulb" size={17} />
          {/* только новые с прошлого захода: «+3»; новых нет — ничего (решение 299) */}
          {ideasNew > 0 && view !== 'ideas' && <i className="ask-new">+{ideasNew > 99 ? 99 : ideasNew}</i>}
        </button>
        {/* «Позже» (часы с числом) отсюда убрана по слову пользователя (решение 300): отложенные видны в Списке */}
        {filtered.length > 0 && !status && (
          <span className="ask-filter">
            <Icon name="filter" size={13} stroke={2} />
            <span>
              {filtered[0]}
              {filtered.length > 1 ? ` +${filtered.length - 1}` : ''}
            </span>
            <button onClick={() => set({ cats: [], statuses: [], range: 'all' })} title={t('Снять фильтр', 'Clear the filter')} aria-label={t('Снять фильтр', 'Clear the filter')}>
              <Icon name="close" size={11} stroke={2.2} />
            </button>
          </span>
        )}
        {status ? (
          <span className={`ask-status is-${status}`} role="status">
            {status === 'done' ? (
              <>
                <Icon name="check" size={16} stroke={2.2} className="ask-ok" />
                {made.length ? (
                  <>
                    <span className="ask-status-text">{lang === 'ru' ? `${made.length === 1 ? 'Стал пузырь' : `Стало ${made.length} ${plural(made.length, 'пузырь', 'пузыря', 'пузырей')}`}:` : `${made.length} ${made.length === 1 ? 'bubble' : 'bubbles'}:`}</span>
                    {made.slice(0, 2).map((b) => (
                      <button key={b.id} className="ask-chip hue is-small" style={{ ['--h' as string]: groupOf(graph, b)?.hue ?? 265 }} onClick={() => (setSent(null), goBubble(b))}>
                        <i />
                        <span>{b.title.length > 16 ? `${b.title.slice(0, 15)}…` : b.title}</span>
                      </button>
                    ))}
                    {made.length > 2 && <em>+{made.length - 2}</em>}
                  </>
                ) : (
                  <span className="ask-status-text">{t('Claude прочитал', 'Claude has read it')}</span>
                )}
              </>
            ) : (
              <>
                {status === 'busy' ? <Persona mood="thinking" size={22} still={shot} /> : <Icon name="inbox" size={15} className="ask-wait" />}
                <span className="ask-status-text" title={status === 'wait' ? t('Чат Claude сейчас не запущен. Просьба лежит во «Входящих» — Claude возьмёт её, когда ты ему напишешь', 'The Claude chat is not running. The request is in the Inbox — Claude picks it up when you write to it') : undefined}>
                  {status === 'busy' ? t('Claude разбирает просьбу…', 'Claude is reading the request…') : t('Во Входящих, ждёт Claude', 'In the Inbox, waiting for Claude')}
                </span>
                <button
                  className="ask-undo"
                  onClick={async () => {
                    const id = sent!.id;
                    setSent(null);
                    await actions.unsay(id);
                  }}
                >
                  {t('Отменить', 'Undo')}
                </button>
              </>
            )}
          </span>
        ) : (
          <input
            ref={input}
            value={q}
            maxLength={4000}
            placeholder={t('Попросить или найти…', 'Ask or find…')}
            aria-label={t('Попросить Claude или найти пузырь', 'Ask Claude or find a bubble')}
            enterKeyHint="send"
            spellCheck={false}
            onPaste={(e) => {
              // ⌘V с картинкой или файлом — прикрепляем к новой просьбе, как скрепкой; текст вставляется как всегда (решение 262)
              const list = Array.from(e.clipboardData.files);
              if (!list.length) return;
              e.preventDefault();
              attach(list);
            }}
            onFocus={() => !get().spotlight && set({ spotlight: true, toast: null })}
            onBlur={() => {
              // курсор ушёл из строки (меню микрофона — часть строки) — строка сворачивается, написанное остаётся
              window.setTimeout(() => {
                const a = document.activeElement;
                if (a === input.current || box.current?.contains(a) || a?.closest?.('.vmenu')) return;
                if (get().spotlight) set({ spotlight: false });
              }, 0);
            }}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              const k = e.key;
              if (k === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault();
                enter(e.metaKey || e.ctrlKey);
              } else if (k === 'ArrowUp') {
                e.preventDefault();
                if (order.length) setSel(order[Math.max(0, at - 1)]);
              } else if (k === 'ArrowDown') {
                e.preventDefault();
                setSel(at + 1 >= order.length ? null : order[at + 1]);
              } else if (k === 'Escape') {
                e.preventDefault();
                // первый Esc снимает выбор и стирает написанное, второй — уводит курсор
                if (sel) setSel(null);
                else if (q) setQ('');
                else set({ spotlight: false });
              } else if ((e.metaKey || e.ctrlKey) && k.toLowerCase() === 'k') {
                e.preventDefault();
                set({ spotlight: false });
              }
              e.stopPropagation();
            }}
          />
        )}
        {!status && !open && !q && <span className="ask-kbd">⌘K</span>}
        {!status && (
          // скрепка — как в поле разговора пузыря: файл к новой просьбе; лежит в media/inbox, Claude видит путь
          <button
            type="button"
            className={`ask-inbox ask-clip${files.length ? ' on' : ''}`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => picker.current?.click()}
            title={files.length ? t(`Прикреплено: ${files.map((f) => f.name).join(', ')}. Ещё файл?`, `Attached: ${files.map((f) => f.name).join(', ')}. Add another?`) : t('Прикрепить файл к новой просьбе', 'Attach a file to a new request')}
            aria-label={t('Прикрепить файл', 'Attach a file')}
          >
            <Icon name="clip" size={17} />
            {files.length > 0 && <i className="ask-badge">{files.length}</i>}
          </button>
        )}
        <input
          ref={picker}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            attach(Array.from(e.currentTarget.files ?? []));
            e.currentTarget.value = '';
          }}
        />
        {!status && (
          <MicButton
            keep="ask"
            field={() => input.current}
            onText={(said) => {
              // микрофон только печатает в строку: голосовых команд нет
              setQ((v) => (v.trim() ? `${v.replace(/\s*$/, '')} ${said}` : said));
              set({ spotlight: true, toast: null });
              input.current?.focus({ preventScroll: true });
            }}
          />
        )}
        {open && canSay && !status && (
          <button className="ask-send" onMouseDown={(e) => e.preventDefault()} onClick={() => enter(false)} disabled={busy} aria-label={t('Отправить', 'Send')}>
            <Icon name="up" size={16} stroke={2.4} />
          </button>
        )}
      </div>
    </div>
  );
}
