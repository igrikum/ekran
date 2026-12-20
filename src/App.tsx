import { AnimatePresence } from 'motion/react';
import { Tip } from './ui/Tip';
import { useEffect } from 'react';
import { actions, get, load, reducedMotion, resolvedTheme, set, useStore, useT } from './store';
import { changesSince, guideNext, guideQueue } from './lib';
import { GraphView } from './graph/GraphView';
import { Brand, Dock, InboxBack, SideSwitch, TimeBar, Tools, ViewSwitch } from './ui/chrome';
import { AskBar } from './ui/AskBar';
import { IdeasView } from './views/Ideas';
import { PermBanner } from './ui/PermBanner';
import { UpdateBanner } from './ui/UpdateBanner';
import { OfflineBanner } from './ui/OfflineBanner';
import { PomoBreak } from './ui/Pomodoro';
import { ReportSheet } from './report/ReportSheet';
import { ActionPlatePiece } from './report/ActionPlate';
import { Morning } from './views/Morning';
import { Pics } from './views/Pics';
import { Inbox } from './views/Inbox';
import { ListView } from './views/ListView';
import { BoardView } from './views/Board';
import { SettingsSheet } from './ui/SettingsSheet';
import { MyClaudeSheet } from './ui/MyClaude';
import { ViewSheet } from './ui/ViewTool';
import { RemindSheet } from './ui/RemindSheet';
import { GROUP_PIECE, GroupAcceptPiece, QuickMenu } from './ui/QuickMenu';
import { AudioMenuPiece, MENU_PIECE, MediaMenu } from './ui/MediaMenu';
import { FILE_LINKS_PIECE, FileLinksPiece } from './report/FileLinksPiece';
import { Help } from './ui/Help';
import { Toast } from './ui/Toast';
import { Persona } from './ui/Persona';

/* Внешние ссылки на Экране (решение 237): открываются в обычном браузере человека, Экран остаётся на месте.
   Ловим щелчок раньше всех, в том числе по ссылкам внутри рисунков (тень) — по composedPath. */
function useOutsideLinks() {
  useEffect(() => {
    const on = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0) return;
      const a = e.composedPath().find((n): n is HTMLAnchorElement => n instanceof HTMLAnchorElement && !!n.href);
      if (!a) return;
      let u: URL;
      try {
        u = new URL(a.href, location.href);
      } catch {
        return;
      }
      if ((u.protocol !== 'http:' && u.protocol !== 'https:') || u.origin === location.origin) return;
      e.preventDefault();
      fetch('/api/link/open', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: u.href }) })
        .then((r) => r.json())
        .then((j) => {
          if (!j?.ok) window.open(u.href, '_blank', 'noopener,noreferrer');
        })
        .catch(() => window.open(u.href, '_blank', 'noopener,noreferrer'));
    };
    document.addEventListener('click', on, true);
    return () => document.removeEventListener('click', on, true);
  }, []);
}

/** Окошко отчёта с куском «одна красная плашка» (piece, part: "action-plate") — решение 350. */
// "action-plate-chat" — та же плашка, когда просят написать в чате: без кнопки (решение 354)
const PLATE_PIECE = typeof location !== 'undefined' && /^action-plate(-chat)?$/.test(new URLSearchParams(location.search).get('part') ?? '');

export function App() {
  useOutsideLinks();
  const t = useT();
  const loaded = useStore((s) => s.loaded);
  const error = useStore((s) => s.error);
  const hasGraph = useStore((s) => !!s.data.graph);
  const problems = useStore((s) => s.data.problems);
  const side = useStore((s) => s.side);
  const flip = useStore((s) => s.flip);
  const shade = useStore((s) => s.shade);
  const view = useStore((s) => s.view);
  // открыто окно из строки внизу (Входящие, Идеи, Медиа) — виджеты слева уходят под него (ревизия слоёв 02.12.2026)
  const winOpen = useStore((s) => s.view === 'inbox' || s.view === 'ideas' || s.pics);
  const inboxFrom = useStore((s) => s.inboxFrom);
  // вид под окном Входящих или Идей
  const under = view === 'inbox' || view === 'ideas' ? inboxFrom : view;
  const theme = useStore(resolvedTheme);
  const reduced = useStore(reducedMotion);
  const lang = useStore((s) => s.settings.lang);

  useEffect(() => {
    void load().then(() => {
      const s = get();
      const p = new URLSearchParams(location.search);
      if (!s.data.graph) return;
      // живой кусок Экрана внутри отчёта (решение 254): только граф, без панелей и сводки «Пока тебя не было»
      if (p.get('embed') === '1') {
        document.documentElement.dataset.embed = '1';
        // окошко в отчёте с новым за флагом (?try=…) — весь Экран, с шапкой: новое чаще всего в ней
        const tr = p.get('try');
        if (tr) document.documentElement.dataset.try = tr;
        // любое окошко с отчётом (#/b/<id>), с флагом ?try= или без: только сам отчёт, без графа, шапки, листалки и подложки
        // («зачем ты мне опять засунул это сюда?», 12.12.2026; 13.12 — снова, потому что прошлая починка срабатывала только с ?try=).
        // Отчёт не закрывается: ушли с него — возвращаемся, иначе под ним снова весь граф
        const home = location.hash;
        if (home.startsWith('#/b/') && !p.get('part')) {
          document.documentElement.dataset.part = 'report';
          window.addEventListener('hashchange', () => {
            if (!location.hash.startsWith('#/b/')) location.hash = home;
          });
        }
        if (p.get('my') === '1') set({ myOpen: true });
        // кусок шапки в отчёте (решение 292): только окно «Мой Claude» или только панель «Claude сейчас», без графа и кнопок
        const part = p.get('part');
        // и одна красная плашка «нужно твоё действие» (решение 350): сама деталь из кода, без поля ввода и отчёта
        if (part === 'my-claude' || part === 'brand' || part === 'action-plate' || part === 'action-plate-chat' || part === 'audio-menu' || part === 'group-accept' || part === 'file-links') {
          document.documentElement.dataset.part = part === 'action-plate-chat' ? 'action-plate' : part;
          if (part === 'my-claude') set({ myOpen: true });
        }
        return;
      }
      const forced = p.get('summary');
      const fresh = changesSince(s.data.graph, s.data.comments, s.since, 'ru', s.acks).length;
      if (p.has('stories')) set({ morning: 'stories' });
      else if (forced === '1' || (forced !== '0' && s.settings.summaryAuto && !s.shot && fresh > 0 && !s.open && s.view === 'graph' && s.side === 'front')) set({ morning: 'summary' });
    });
  }, []);

  useEffect(() => {
    const r = document.documentElement;
    r.dataset.theme = theme;
    r.dataset.side = side;
    r.dataset.motion = reduced ? 'reduced' : 'full';
    r.lang = lang;
  }, [theme, side, reduced, lang]);

  // системные настройки доступности: «Понизить прозрачность» и «Увеличить контраст»
  useEffect(() => {
    const r = document.documentElement;
    const tr = window.matchMedia('(prefers-reduced-transparency: reduce)');
    const co = window.matchMedia('(prefers-contrast: more)');
    const apply = () => {
      r.dataset.transparency = tr.matches ? 'reduced' : 'full';
      r.dataset.contrast = co.matches ? 'more' : 'normal';
    };
    apply();
    tr.addEventListener('change', apply);
    co.addEventListener('change', apply);
    return () => {
      tr.removeEventListener('change', apply);
      co.removeEventListener('change', apply);
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = get();
      const typing = /^(INPUT|TEXTAREA)$/.test((e.target as HTMLElement)?.tagName ?? '') || (e.target as HTMLElement)?.isContentEditable;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        // ⌘K — курсор в строку внизу (ещё раз — убрать). Плашка «Отменить» стоит на месте строки и уступает ей место.
        set({ spotlight: !s.spotlight, toast: null });
        return;
      }
      if (e.key === 'Escape') {
        if (s.menu) set({ menu: null });
        else if (s.help) set({ help: false });
        else if (s.settingsOpen) set({ settingsOpen: false });
        else if (s.viewOpen) set({ viewOpen: false });
        else if (s.myOpen) set({ myOpen: false });
        else if (s.pics) set({ pics: false });
        else if (s.morning !== 'off') set({ morning: 'off' });
        else if (s.open) actions.close();
        else if (s.timeOpen) set({ timeOpen: false, time: null });
        else if (s.view === 'inbox' && s.returnTo) actions.back();
        else if (s.view === 'inbox') actions.toggleInbox();
        else if (s.view === 'ideas') actions.toggleIdeas();
        else if (s.view !== 'graph') set({ view: 'graph' });
        return;
      }
      // ⌘Z — отменить последнее действие на экране. В поле ввода ⌘Z остаётся за текстом.
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'z' && !typing) {
        e.preventDefault();
        void actions.undo();
        return;
      }
      if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
      const overlay = s.spotlight || s.settingsOpen || s.morning !== 'off' || s.help || s.pics;
      if (overlay) return;
      const k = e.key.toLowerCase();
      const map: Record<string, () => void> = {
        '/': () => set({ spotlight: true, toast: null }),
        '?': () => set({ help: true }),
        ',': () => set({ settingsOpen: true }),
        'б': () => set({ settingsOpen: true }),
        n: () => set({ morning: 'summary' }),
        'т': () => set({ morning: 'summary' }),
        i: () => actions.toggleInbox(),
        'ш': () => actions.toggleInbox(),
        g: () => set({ view: 'graph' }),
        l: () => set({ view: s.view === 'list' ? 'graph' : 'list', open: null }),
        // K — страница идей (решение 295: лампочка в строке внизу)
        k: () => actions.toggleIdeas(),
        'л': () => actions.toggleIdeas(),
        'д': () => set({ view: s.view === 'list' ? 'graph' : 'list', open: null }),
        // C — канбан, задачи колонками (в русской раскладке — С)
        c: () => set({ view: s.view === 'board' ? 'graph' : 'board', open: null }),
        'с': () => set({ view: s.view === 'board' ? 'graph' : 'board', open: null }),
        'п': () => set({ view: 'graph' }),
        u: () => actions.flipTo(s.side === 'front' ? 'back' : 'front'),
        'г': () => actions.flipTo(s.side === 'front' ? 'back' : 'front'),
        t: () => set({ timeOpen: !s.timeOpen, time: null }),
        // P — «Медиа»: картинки, видео и файлы из всех отчётов и разговоров проекта
        p: () => set({ pics: true, menu: null }),
        'з': () => set({ pics: true, menu: null }),
        'е': () => set({ timeOpen: !s.timeOpen, time: null }),
      };
      // B — назад в пузырь, из которого только что вышел
      if (!s.open && s.wasIn) map.b = map['и'] = () => {
        actions.fly('bubble', s.wasIn!);
        actions.openBubble(s.wasIn!);
      };
      // Открыт отчёт — J ведёт к соседнему пузырю (то же, что смахивание двумя пальцами).
      // Стрелки пузыри не листают: они нужны картинкам в просмотре, и два смысла у одной клавиши путали.
      if (s.open) {
        map.j = map['о'] = () => void actions.step(1);
      } else {
        // J с графа — открыть первый пузырь, где нужен пользователь (ответ, приёмка, новое)
        map.j = map['о'] = () => {
          const d = s.data;
          if (!d.graph) return;
          const nx = guideNext(guideQueue(d.graph, d.reports, d.comments, s.since, s.acks), s.open);
          if (nx) actions.openBubble(nx.bubble.id);
        };
      }
      if ((s.open && s.trail.length) || (s.view === 'inbox' && s.returnTo && !s.open)) map.Backspace = () => actions.back();
      if (!s.open) {
        Object.assign(map, {
          '0': () => actions.fly('fit'),
          '=': () => actions.fly('zoom', undefined, 1.45),
          '+': () => actions.fly('zoom', undefined, 1.45),
          '-': () => actions.fly('zoom', undefined, 1 / 1.45),
        });
      }
      const fn = map[e.key] ?? map[k];
      if (fn) {
        e.preventDefault();
        fn();
      }
    };
    window.addEventListener('keydown', onKey);
    // Щипок, который никто не взял (над виджетами, верхней полосой, списком), не должен увеличивать всю страницу целиком.
    const onPinch = (e: WheelEvent) => {
      if (e.ctrlKey && !e.defaultPrevented) e.preventDefault();
    };
    window.addEventListener('wheel', onPinch, { passive: false });
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('wheel', onPinch);
    };
  }, []);

  if (!loaded) {
    return (
      <div className="app">
        <div className="boot">
          <Persona mood="thinking" size={64} />
        </div>
      </div>
    );
  }
  if (!hasGraph) {
    return (
      <div className="app">
        <div className="boot">
          <Persona mood="problem" size={72} />
          <h2>{t('Не получилось прочитать граф', "Couldn't read the graph")}</h2>
          <p className="selectable">{error ?? problems.join('; ')}</p>
          <p>{t('Проверь файл screen/data/graph.json — экран обновится сам.', 'Check screen/data/graph.json — the screen will refresh itself.')}</p>
        </div>
      </div>
    );
  }

  return (
    <div className={`app${winOpen ? ' has-win' : ''}`}>
      <div className="stage" data-flip={flip}>
        <div className="stage-inner">
          <GraphView key={side} side={side} />
        </div>
        {/* тень у края круга перехода на Изнанку: только на время перехода, лежит внутри круга и растёт вместе с ним */}
        {shade && <div className="flip-shade" aria-hidden="true" style={{ ['--sx' as string]: `${shade.x}px`, ['--sy' as string]: `${shade.y}px` }} />}

      </div>
      <Tip />
      {PLATE_PIECE && <ActionPlatePiece />}
      {MENU_PIECE && <AudioMenuPiece />}
      {GROUP_PIECE && <GroupAcceptPiece />}
      {FILE_LINKS_PIECE && <FileLinksPiece />}
      {under === 'list' && <ListView />}
      {under === 'board' && <BoardView />}
      {/* живой кусок Экрана в отчёте: переключатель, как сливаются группы (решение 254) */}
      <div className="chrome">
        <div className="chrome-top">
          <Brand />
          <ViewSwitch />
          <Tools />
        </div>
        <Dock />
        <InboxBack />
        <AskBar />
        <PermBanner />
        <UpdateBanner />
        <OfflineBanner />
        {under === 'graph' && (
          <div className="chrome-bottom">
            <div className="chrome-left">
              <SideSwitch />
            </div>
            <TimeBar />
          </div>
        )}
      </div>
      {problems.length > 0 && (
        <div className="problems glass selectable" role="alert">
          <b>{t('Не все файлы прочитаны', 'Some files failed to parse')}</b>
          {problems.map((p) => (
            <span key={p}>{p}</span>
          ))}
        </div>
      )}
      {/* Входящие — окно поверх того вида, откуда открыли (решение 236) */}
      {/* окна из строки внизу — одинаковые (решение 297) */}
      <AnimatePresence>
        {view === 'inbox' && <Inbox key="inbox" />}
        {view === 'ideas' && <IdeasView key="ideas" />}
      </AnimatePresence>
      <ReportSheet />
      <Morning />
      <Pics />
      <QuickMenu />
      <MediaMenu />
      <RemindSheet />
      <SettingsSheet />
      <ViewSheet />
      <MyClaudeSheet />
      <Help />
      <Toast />
      <PomoBreak />
    </div>
  );
}

