import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { actions, get, reducedMotion, set, useStore, useT } from '../store';
import type { Bubble, Comment, Graph, Report } from '../types';
import { fmtDay, fmtTime, groupOf, isImageName, media, plural, sameDay, type Lang } from '../lib';
import { isVideoSrc } from '../report/CompareBoard';
import { Icon } from '../ui/Icon';
import { Viewer, type ViewItem } from '../ui/Viewer';
import './pics.css';

/*
 * «Медиа» — окно поверх графа, как «Медиа» в Телеграме: всё, что накопилось в проекте, свежее сверху, по дням.
 * Переключатель «Все · Фото · Видео · Файлы». Собирает картинки и видео из отчётов, файлы, прикреплённые в разговорах пузырей
 * (решение 219), звук из отчётов и ссылки на файлы медиа в списках файлов.
 * Щелчок по фото или видео — просмотр поверх (приближается щипком и колесом); «Открыть в пузыре» — отчёт у этого места.
 * Щелчок по файлу — отчёт или разговор пузыря у этого файла; значок справа открывает сам файл.
 * Повод — отзыв друга («не могу найти, что уже наделал») и слова пользователя: «пусть там не только картинки, но и видео,
 * любые медиа. Как в WhatsApp или Телеграме… чтобы можно было рассортировать». Открывают окно значок в строке внизу и клавиша P.
 */

export type MediaKind = 'photo' | 'video' | 'file';
export type Pic = {
  key: string;
  bubble: Bubble;
  kind: MediaKind;
  /** Путь для media(): внутри папки медиа экрана или адрес. У файла из списка файлов отчёта — путь в проекте (тогда plain = true). */
  src: string;
  thumb: string | null;
  /** Картинка или видео — для совместимости со старым кодом. */
  video: boolean;
  caption?: string;
  at: number;
  order: number;
  /** Откуда: часть отчёта или комментарий в разговоре пузыря. */
  block: string;
  talk?: string;
  audio?: boolean;
  /** Путь в проекте, а не в папке медиа: сам файл открыть ссылкой нельзя, только через отчёт. */
  plain?: boolean;
};

const AUDIO = /\.(mp3|wav|m4a|aac|ogg|oga|flac|opus)(\?|#|$)/i;
const MEDIA_EXT = /\.(png|jpe?g|webp|gif|svg|avif|mp4|webm|mov|m4v|mp3|wav|m4a|aac|ogg|oga|flac|opus|pdf)$/i;
const kindOf = (src: string): MediaKind => (isVideoSrc(src) ? 'video' : isImageName(src.split(/[?#]/)[0]) ? 'photo' : 'file');
export const nameOf = (src: string) => decodeURIComponent(src.split(/[?#]/)[0].split('/').pop() || src);

/** Всё медиа проекта: картинки и видео из отчётов, звук, медиа из списков файлов и файлы из разговоров пузырей. Свежее сверху. */
export function collectPics(graph: Graph, reports: Record<string, Report>, comments: Comment[] = []): Pic[] {
  const out: Pic[] = [];
  let order = 0;
  const byId = new Map(graph.bubbles.map((b) => [b.id, b]));
  for (const b of graph.bubbles) {
    const r = reports[b.id];
    if (!r?.blocks?.length) continue;
    const seen = new Set<string>();
    const first = +new Date(r.log?.[0]?.at ?? r.updatedAt ?? b.createdAt) || +new Date(b.createdAt) || 0;
    for (const k of r.blocks) {
      const at = +new Date(k.addedAt ?? '') || first;
      const add = (src: string | undefined, caption?: string, poster?: string, extra: Partial<Pic> = {}) => {
        if (!src || typeof src !== 'string' || seen.has(src)) return;
        seen.add(src);
        const kind = extra.plain ? 'file' : kindOf(src);
        const video = kind === 'video';
        out.push({ key: `${b.id}/${k.id}/${src}`, bubble: b, kind, block: k.id, src, thumb: kind === 'photo' ? src : video ? (poster ?? null) : null, video, caption, at, order: order++, ...extra });
      };
      if (k.type === 'gallery') for (const it of k.items ?? []) add(it?.src, it?.caption ?? it?.label);
      else if (k.type === 'compare') {
        for (const it of k.items ?? []) add(it?.src, it?.label ?? it?.caption);
        add(k.before?.src, k.before?.label);
        add(k.after?.src, k.after?.label);
      } else if (k.type === 'video') add(k.src, k.caption, k.poster);
      else if (k.type === 'audio') add(k.src, k.caption, undefined, { audio: true });
      else if (k.type === 'files')
        for (const it of k.items ?? []) {
          if (!it?.path || it.change === 'removed' || !MEDIA_EXT.test(it.path)) continue;
          // файл в папке медиа экрана открывается как картинка или видео; любой другой — только через отчёт
          const inMedia = it.path.match(/^(?:screen\/data\/)?media\/(.+)$/)?.[1];
          add(inMedia ?? it.path, it.note, undefined, inMedia ? { audio: AUDIO.test(it.path) } : { plain: true, audio: AUDIO.test(it.path) });
        }
    }
  }
  for (const c of comments) {
    if (!c.files?.length) continue;
    const b = byId.get(c.bubbleId);
    if (!b) continue;
    const at = +new Date(c.at) || 0;
    for (const f of c.files) {
      if (typeof f !== 'string' || !f) continue;
      const kind = kindOf(f);
      out.push({ key: `${b.id}/${c.id}/${f}`, bubble: b, kind, block: c.blockId ?? '', talk: c.id, src: f, thumb: kind === 'photo' ? f : null, video: kind === 'video', caption: c.text?.trim() ? c.text.trim().slice(0, 120) : undefined, at, order: order++, audio: AUDIO.test(f) });
    }
  }
  return out.sort((a, b) => b.at - a.at || a.order - b.order);
}

/** День подписью: «Сегодня», «Вчера», «22 ноября». */
function dayTitle(t: number, lang: Lang) {
  const d = new Date(t);
  const now = new Date();
  if (sameDay(d, now)) return lang === 'ru' ? 'Сегодня' : 'Today';
  const y = new Date(now);
  y.setDate(y.getDate() - 1);
  if (sameDay(d, y)) return lang === 'ru' ? 'Вчера' : 'Yesterday';
  return fmtDay(t, lang) + (d.getFullYear() !== now.getFullYear() ? ` ${d.getFullYear()}` : '');
}

/** Открыть отчёт пузыря и подвести его к месту: к картинке в части отчёта или к файлу в разговоре. Пузырь на Изнанке — сначала перевернуть экран. */
export function openPic(p: Pick<Pic, 'bubble' | 'block' | 'src'> & { talk?: string }) {
  const id = p.bubble.id;
  set({ pics: false, spotlight: false, seek: { id, block: p.block, src: p.src, n: Date.now(), ...(p.talk ? { talk: true } : {}) } });
  const to = p.bubble.archived ? 'back' : 'front';
  if (get().side !== to) {
    actions.flipTo(to);
    window.setTimeout(() => {
      actions.fly('bubble', id);
      actions.openBubble(id);
    }, 1000);
  } else {
    if (get().view !== 'graph') set({ view: 'graph' });
    actions.fly('bubble', id);
    actions.openBubble(id);
  }
}

type Tab = 'all' | 'photo' | 'video' | 'file';
const TABS: { id: Tab; ru: string; en: string }[] = [
  { id: 'all', ru: 'Все', en: 'All' },
  { id: 'photo', ru: 'Фото', en: 'Photos' },
  { id: 'video', ru: 'Видео', en: 'Videos' },
  { id: 'file', ru: 'Файлы', en: 'Files' },
];
/** Вкладка помнится, пока открыт экран: закрыл окно и открыл снова — там же. */
let lastTab: Tab = 'all';

export function Pics() {
  const open = useStore((s) => s.pics);
  return <AnimatePresence>{open && <PicsSheet key="pics" />}</AnimatePresence>;
}

function PicsSheet() {
  const t = useT();
  const lang = useStore((s) => s.settings.lang);
  const shot = useStore((s) => s.shot);
  const reduced = useStore(reducedMotion);
  const graph = useStore((s) => s.data.graph);
  const reports = useStore((s) => s.data.reports);
  const comments = useStore((s) => s.data.comments);
  const pics = useMemo(() => (graph ? collectPics(graph, reports, comments) : []), [graph, reports, comments]);
  const [tab, setTabState] = useState<Tab>(lastTab);
  const setTab = (x: Tab) => {
    lastTab = x;
    setTabState(x);
    body.current?.scrollTo({ top: 0 });
  };
  const counts = useMemo(() => {
    const c = { all: pics.length, photo: 0, video: 0, file: 0 };
    for (const p of pics) c[p.kind]++;
    return c;
  }, [pics]);
  const list = useMemo(() => (tab === 'all' ? pics : pics.filter((p) => p.kind === tab)), [pics, tab]);
  // просмотр листает только картинки и видео этой вкладки, по порядку окна
  const visual = useMemo(() => list.filter((p) => p.kind !== 'file'), [list]);
  const [view, setView] = useState<number | null>(null);
  const days = useMemo(() => {
    const out: { key: string; title: string; tiles: Pic[]; files: Pic[] }[] = [];
    for (const p of list) {
      const d = new Date(p.at);
      const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
      if (out.at(-1)?.key !== key) out.push({ key, title: dayTitle(p.at, lang), tiles: [], files: [] });
      (p.kind === 'file' ? out.at(-1)!.files : out.at(-1)!.tiles).push(p);
    }
    return out;
  }, [list, lang]);
  const tasks = useMemo(() => new Set(pics.map((p) => p.bubble.id)).size, [pics]);
  const close = () => set({ pics: false });
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => body.current?.focus({ preventScroll: true }), []);
  const hueOf = (b: Bubble) => (graph ? groupOf(graph, b)?.hue ?? 265 : 265);
  const items = useMemo<ViewItem[]>(
    () =>
      visual.map((p) => ({
        src: p.src,
        poster: p.video ? (p.thumb ?? undefined) : undefined,
        caption: p.caption,
        label: (
          <span className="vw-who hue" style={{ ['--h' as string]: hueOf(p.bubble) }}>
            <span className="dot" />
            {p.bubble.title}
          </span>
        ),
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [visual, graph],
  );
  if (!graph) return null;
  const empty = {
    all: t('Медиа пока нет. Картинки и видео Claude кладёт в отчёты задач, файлы ты прикрепляешь в разговоре пузыря — всё появится здесь само.', 'No media yet. Claude puts pictures and videos into task reports, you attach files in a bubble’s conversation — everything shows up here by itself.'),
    photo: t('Фото пока нет.', 'No photos yet.'),
    video: t('Видео пока нет.', 'No videos yet.'),
    file: t('Файлов пока нет. Прикрепи файл скрепкой в разговоре пузыря — он появится здесь.', 'No files yet. Attach one with the paperclip in a bubble’s conversation — it will show up here.'),
  }[tab];
  return (
    <>
      {/* окно из строки внизу — как Входящие (решение 262): между верхней панелью и строкой, обе живые */}
      <motion.div className="pics-scrim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={close} />
      <div className="pics-wrap">
        <motion.section
          className="pics glass"
          initial={shot || reduced ? false : { opacity: 0, y: 24, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={reduced ? { opacity: 0, transition: { duration: 0.1 } } : { opacity: 0, scale: 0.97, y: 8, transition: { duration: 0.15 } }}
          transition={{ type: 'spring', stiffness: 280, damping: 28 }}
          role="dialog"
          aria-label={t('Медиа', 'Media')}
        >
          <header className="pics-head">
            <h2>{t('Медиа', 'Media')}</h2>
            {pics.length > 0 && <span className="pics-count">{lang === 'ru' ? `${pics.length} из ${tasks} ${plural(tasks, 'задачи', 'задач', 'задач')}` : `${pics.length} from ${tasks} ${tasks === 1 ? 'task' : 'tasks'}`}</span>}
            <button className="tool sheet-close" onClick={close} title="Esc" aria-label={t('Закрыть', 'Close')}>
              <Icon name="close" />
            </button>
          </header>
          <div className="pics-seg" role="tablist" aria-label={t('Что показать', 'What to show')}>
            {TABS.map((x) => (
              <button key={x.id} role="tab" aria-selected={tab === x.id} className={tab === x.id ? 'on' : undefined} onClick={() => setTab(x.id)}>
                {tab === x.id && <motion.i className="pics-seg-pill" layoutId="pics-seg" transition={reduced ? { duration: 0 } : { type: 'spring', stiffness: 420, damping: 34 }} />}
                <span>{lang === 'ru' ? x.ru : x.en}</span>
                <em>{counts[x.id]}</em>
              </button>
            ))}
          </div>
          <div className="pics-body" ref={body} tabIndex={-1}>
            {days.length === 0 ? (
              <p className="pics-empty">{empty}</p>
            ) : (
              days.map((d) => (
                <section key={d.key} className="pics-day">
                  <h3>
                    {d.title} <em>{d.tiles.length + d.files.length}</em>
                  </h3>
                  {d.tiles.length > 0 && (
                    <div className="pics-grid">
                      {d.tiles.map((p) => (
                        <Tile key={p.key} p={p} hue={hueOf(p.bubble)} onOpen={() => setView(visual.indexOf(p))} />
                      ))}
                    </div>
                  )}
                  {d.files.length > 0 && (
                    <ul className="pics-files">
                      {d.files.map((p) => (
                        <FileRow key={p.key} p={p} hue={hueOf(p.bubble)} />
                      ))}
                    </ul>
                  )}
                </section>
              ))
            )}
          </div>
        </motion.section>
      </div>
      <Viewer items={items} index={view} onIndex={setView} onOpen={(i) => openPic(visual[i])} openTitle={t('Открыть в пузыре: отчёт у этого места  ↩', 'Open in its bubble, at this spot  ↩')} />
    </>
  );
}

function Tile({ p, hue, onOpen }: { p: Pic; hue: number; onOpen: () => void }) {
  const t = useT();
  return (
    <button className="pic hue" data-bubble={p.bubble.id} data-kind={p.kind} style={{ ['--h' as string]: hue }} onClick={onOpen} title={p.caption ? `${p.caption} — ${p.bubble.title}` : p.bubble.title} aria-label={t(`Посмотреть: из задачи «${p.bubble.title}»`, `View: from “${p.bubble.title}”`)}>
      <span className="pic-frame">
        {p.thumb ? <img src={media(p.thumb)} alt="" loading="lazy" decoding="async" draggable={false} /> : <LazyVideo src={media(p.src)} />}
        {p.video && (
          <i className="pic-play" aria-hidden>
            <Icon name="play" size={14} stroke={2} />
          </i>
        )}
        {p.talk && (
          <i className="pic-talk" aria-hidden>
            <Icon name="clip" size={13} stroke={1.9} />
          </i>
        )}
      </span>
      <span className="pic-cap">
        <span className="dot" />
        <span>{p.bubble.title}</span>
      </span>
    </button>
  );
}

/** Файл строкой: значок вида, имя, пузырь, время. Щелчок — отчёт или разговор пузыря у этого файла; стрелка справа — сам файл. */
function FileRow({ p, hue }: { p: Pic; hue: number }) {
  const t = useT();
  const name = nameOf(p.src);
  const ext = name.includes('.') ? name.split('.').pop()!.toUpperCase().slice(0, 4) : '';
  const icon = p.audio ? 'sound' : p.kind === 'photo' ? 'image' : p.kind === 'video' ? 'play' : 'file';
  return (
    <li className="pics-file hue" style={{ ['--h' as string]: hue }} data-bubble={p.bubble.id}>
      <button className="pics-file-main" onClick={() => openPic(p)} title={p.talk ? t('Открыть разговор пузыря у этого файла', 'Open the bubble’s conversation at this file') : t('Открыть отчёт у этого файла', 'Open the report at this file')}>
        <i className="pics-file-ico">
          <Icon name={icon} size={17} />
          {ext && <b>{ext}</b>}
        </i>
        <span className="pics-file-text">
          <span className="pics-file-name">{name}</span>
          <span className="pics-file-meta">
            <span className="dot" />
            <span className="pics-file-who">{p.bubble.title}</span>
            <span className="pics-file-when">
             , {p.talk ? t('в разговоре', 'in conversation') : t('в отчёте', 'in report')}, {fmtTime(p.at)}
            </span>
          </span>
        </span>
      </button>
      {!p.plain && (
        <a className="pics-file-open" href={media(p.src)} target="_blank" rel="noreferrer" title={t('Открыть сам файл в новой вкладке', 'Open the file itself in a new tab')} aria-label={t('Открыть файл', 'Open the file')}>
          <Icon name="external" size={15} />
        </a>
      )}
    </li>
  );
}

/** Видео без обложки: первый кадр грузится, только когда плитка видна, — иначе десятки роликов качались бы разом. */
function LazyVideo({ src }: { src: string }) {
  const el = useRef<HTMLVideoElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const v = el.current;
    if (!v || near) return;
    if (typeof IntersectionObserver === 'undefined') return void setNear(true);
    const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && setNear(true), { rootMargin: '200px' });
    io.observe(v);
    return () => io.disconnect();
  }, [near]);
  return <video ref={el} src={near ? `${src}#t=0.1` : undefined} muted playsInline preload="metadata" tabIndex={-1} />;
}
