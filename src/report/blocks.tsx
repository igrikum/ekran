import { Fragment, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { motion } from 'motion/react';
import type { Block, Bubble, Comment, Knob, MediaRef } from '../types';
import { CompareBoard, isVideoSrc } from './CompareBoard';
import { Pano } from './Pano';
import { actions, useStore, useT } from '../store';
import { answersOf, fmtTime, hash01, media } from '../lib';
import { Icon } from '../ui/Icon';
import { Viewer } from '../ui/Viewer';
import { MarkPlace, PEN_EVENT } from './Marker';
import { Persona, type Mood } from '../ui/Persona';
import { PlayFrame } from '../ui/PlayFrame';
import { AudioPlayer } from './AudioPlayer';
import { VideoPlayer } from './VideoPlayer';
import { StatusGlyph, STATUS_META } from '../ui/status';
import './art.css';
import { useDraft } from '../draft';
import { ProjectsList } from './Projects';
import { splitBarePaths } from './paths';

/* ───────────── текст с лёгкой разметкой: **жирный**, `код`, [ссылка](url), голые URL и пути к файлам ───────────── */

export function Inline({ text }: { text: string }) {
  const parts: ReactNode[] = [];
  // простой текст: голый путь к файлу проекта нажимается и без обратных кавычек (пузырь file-path-links)
  const plain = (s: string) => {
    for (const x of splitBarePaths(s)) parts.push(x.path ? <FilePath key={i++} p={x.text} bare /> : x.text);
  };
  const re = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\)|https?:\/\/[^\s)]+)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) plain(text.slice(last, m.index));
    const tok = m[0];
    // внутри жирного — та же разметка: **[Открыть сайт](https://…)** стоял сырым текстом (журнал проекта студии, 14.12.2026)
    if (tok.startsWith('**')) parts.push(<strong key={i++}><Inline text={tok.slice(2, -2)} /></strong>);
    else if (tok.startsWith('`')) parts.push(looksLikePath(tok.slice(1, -1)) ? <FilePath key={i++} p={tok.slice(1, -1)} quiet /> : <code key={i++}>{tok.slice(1, -1)}</code>);
    else if (tok.startsWith('[')) {
      const mm = /\[([^\]]+)\]\(([^)]+)\)/.exec(tok)!;
      const internal = mm[2].startsWith('#');
      const bubble = /^#\/(?:back\/)?b\/(.+)$/.exec(mm[2]);
      if (bubble) {
        parts.push(<BubbleLink key={i++} id={decodeURIComponent(bubble[1])} label={mm[1]} />);
        last = m.index + tok.length;
        continue;
      }
      parts.push(
        <a key={i++} href={mm[2]} {...(internal ? {} : { target: '_blank', rel: 'noreferrer' })}>
          {mm[1]}
        </a>,
      );
    } else
      parts.push(
        <a key={i++} href={tok} target="_blank" rel="noreferrer">
          {tok.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')}
        </a>,
      );
    last = m.index + tok.length;
  }
  if (last < text.length) plain(text.slice(last));
  return <>{parts}</>;
}

/* ───────────── пути к файлам нажимаются (решение 21C) ───────────── */

/** Похоже на путь к файлу: есть папка или расширение, нет примет команды. Есть ли такой файл — решает сервер. */
export const looksLikePath = (s: string) =>
  s.length >= 3 && s.length <= 400 && !/[\n<>|*?"$;{}]|^https?:|^-|\s-{1,2}[a-z]/i.test(s) && !/^(npm|npx|node|git|screen|open|cd|ls)\s/.test(s) && (/\//.test(s) || /\.[a-z0-9]{1,6}(:\d+(:\d+)?)?$/i.test(s));

// Один запрос на все пути, которые показались на экране за мгновение; ответ запоминается до перезагрузки страницы.
// Голый путь из текста (bare) спрашивается отдельно, с inside: он считается, только если лежит в папке проекта.
const key = (p: string, bare?: boolean) => (bare ? `\u0001${p}` : p);
const known = new Map<string, boolean>();
const waiting = new Set<string>();
const listeners = new Set<() => void>();
let timer = 0;
const askExists = (k: string) => {
  if (known.has(k) || waiting.has(k)) return;
  waiting.add(k);
  if (timer) return;
  timer = window.setTimeout(() => {
    timer = 0;
    const all = [...waiting];
    all.forEach((x) => waiting.delete(x));
    for (const bare of [false, true]) {
      const keys = all.filter((x) => x.startsWith('\u0001') === bare);
      for (let n = 0; n < keys.length; n += 400) {
        const part = keys.slice(n, n + 400);
        const paths = part.map((x) => (bare ? x.slice(1) : x));
        fetch('/api/file/exists', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ paths, ...(bare ? { inside: true } : {}) }) })
          .then((r) => r.json())
          .then((j) => part.forEach((x, k) => known.set(x, !!j?.result?.[paths[k]])))
          .catch(() => part.forEach((x) => known.set(x, false)))
          .finally(() => listeners.forEach((f) => f()));
      }
    }
  }, 40);
};
function useExists(k: string) {
  const [, tick] = useState(0);
  useEffect(() => {
    const f = () => tick((n) => n + 1);
    listeners.add(f);
    askExists(k);
    return () => void listeners.delete(f);
  }, [k]);
  return known.get(k);
}

/**
 * Путь к файлу проекта. Щелчок — показать файл в Finder; значок рядом (виден при наведении) — открыть сам файл.
 * Файла нет — обычный текст; в списке файлов ещё и серое «файла нет». quiet — без этой подписи (путь в тексте, удалённый файл).
 * bare — путь из простого текста, без обратных кавычек: нажимается, только если файл лежит в папке проекта; иначе остаётся тем же текстом.
 */
export function FilePath({ p, quiet, bare }: { p: string; quiet?: boolean; bare?: boolean }) {
  const t = useT();
  const k = key(p, bare);
  const exists = useExists(k);
  const go = async (e: React.MouseEvent, how: 'reveal' | 'open') => {
    e.preventDefault();
    e.stopPropagation();
    // выделял текст мышью — это не щелчок
    if (how === 'reveal' && String(window.getSelection?.() ?? '').trim()) return;
    const r = await fetch('/api/file/open', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: p, how, ...(bare ? { inside: true } : {}) }) })
      .then((x) => x.json())
      .catch(() => null);
    if (r?.ok && r.result?.exists === false) {
      known.set(k, false);
      listeners.forEach((f) => f());
    }
  };
  if (!exists && bare) return <>{p}</>;
  if (!exists)
    return (
      <>
        <code>{p}</code>
        {exists === false && !quiet && <span className="fpath-none">{t('файла нет', 'no such file')}</span>}
      </>
    );
  return (
    <span className="fpath">
      <code role="link" tabIndex={0} onClick={(e) => void go(e, 'reveal')} onKeyDown={(e) => e.key === 'Enter' && void go(e as unknown as React.MouseEvent, 'reveal')} title={t('Показать в Finder', 'Show in Finder')}>
        {p}
      </code>
      <button type="button" className="fpath-open" onClick={(e) => void go(e, 'open')} aria-label={t('Открыть файл', 'Open the file')} title={t('Открыть файл', 'Open the file')}>
        <Icon name="external" size={12} />
      </button>
    </span>
  );
}

/**
 * Живая ссылка на пузырь. Статус рядом с названием берётся из графа в момент показа,
 * поэтому упоминание пузыря в любом отчёте не устаревает и Claude не нужно его править.
 */
function BubbleLink({ id, label }: { id: string; label: string }) {
  const lang = useStore((s) => s.settings.lang);
  const b = useStore((s) => s.data.graph?.bubbles.find((x) => x.id === id));
  if (!b) return <>{label}</>;
  return (
    <a className="bubble-link" href={`#/${b.archived ? 'back/' : ''}b/${encodeURIComponent(id)}`} title={`${STATUS_META[b.status][lang]}${b.archived ? (lang === 'ru' ? ', на Изнанке' : ', on the Underside') : ''}`}>
      {label}
      <StatusGlyph status={b.status} size={13} />
      {b.archived && <Icon name="archive" size={13} />}
    </a>
  );
}

/** Если пункт чек-листа целиком — ссылка на пузырь, его состояние ведёт сам пузырь. */
export function liveItem(text: string, bubbles: Bubble[] | undefined) {
  const m = /^\[([^\]]+)\]\(#\/(?:back\/)?b\/([^)]+)\)$/.exec(text.trim());
  if (!m) return null;
  return bubbles?.find((b) => b.id === decodeURIComponent(m[2])) ?? null;
}

export function liveNote(b: Bubble, lang: 'ru' | 'en') {
  const ru = lang === 'ru';
  if (b.archived) return b.status === 'done' ? (ru ? 'принято, лежит на Изнанке' : 'accepted, on the Underside') : ru ? 'убрано на Изнанку' : 'moved to the Underside';
  if (b.status === 'waiting' || b.status === 'blocked') return b.needs ?? STATUS_META[b.status][lang].toLowerCase();
  if (b.status === 'done') return ru ? 'готово, ждёт твоего «Принять»' : 'done, waiting for your Accept';
  if (b.status === 'working') return ru ? 'в работе' : 'in progress';
  if (b.status === 'idea') return ru ? 'идея, лежит в идеях' : 'an idea, in the ideas';
  return ru ? 'ещё не начато' : 'not started';
}

/** Абзац делится на куски: подряд идущие пункты «- …» — список, «1. …» (от двух подряд) — нумерованный, остальное — текст. Заголовок над списком без пустой строки больше не склеивает список в одну строку. */
// Таблица «| … |» и заголовок «# …» в тексте рисуются как таблица и заголовок, а не сырыми значками
// (журнал проекта, 04.12.2026: человек видел разметку вместо таблицы).
type RunKind = 'p' | 'ul' | 'ol' | 'h' | 'table';
function textRuns(p: string): { kind: RunKind; lines: string[] }[] {
  const kindOf = (l: string): RunKind => (/^\s*\|.*\|\s*$/.test(l) ? 'table' : /^#{1,6}\s/.test(l) ? 'h' : /^[-•*]\s/.test(l) ? 'ul' : /^\d+[.)]\s/.test(l) ? 'ol' : 'p');
  const runs: { kind: RunKind; lines: string[] }[] = [];
  for (const l of p.split('\n')) {
    if (!l.trim()) continue;
    const k = kindOf(l);
    const last = runs[runs.length - 1];
    // каждый заголовок — отдельной строкой
    if (last && last.kind === k && k !== 'h') last.lines.push(l);
    else runs.push({ kind: k, lines: [l] });
  }
  // одна строка в палочках — ещё не таблица
  for (const r of runs) if (r.kind === 'table' && r.lines.length < 2) r.kind = 'p';
  // одна строка «2026. …» — ещё не список
  for (const r of runs) if (r.kind === 'ol' && r.lines.length < 2) r.kind = 'p';
  return runs.reduce<typeof runs>((acc, r) => {
    const last = acc[acc.length - 1];
    if (last && last.kind === 'p' && r.kind === 'p') last.lines.push(...r.lines);
    else acc.push(r);
    return acc;
  }, []);
}

function Text({ md }: { md: string }) {
  // блок кода ```…``` — рамкой с моноширинным текстом, а не значками (журнал проекта, 04.12.2026)
  const parts = md.split(/^```[^\n]*\n([\s\S]*?)^```[ \t]*$/m);
  return (
    <div className="b-text selectable">
      {parts.flatMap((part, n) => (n % 2 === 1 ? [<pre key={`code-${n}`} className="b-text-code"><code>{part.replace(/\n$/, '')}</code></pre>] : part.split(/\n{2,}/).flatMap((p, i) => textRuns(p).map((r, k) => {
        const key = `${n}-${i}-${k}`;
        if (r.kind === 'h') return <h4 key={key} className="b-text-h"><Inline text={r.lines[0].replace(/^#{1,6}\s+/, '')} /></h4>;
        if (r.kind === 'table') {
          const cells = (l: string) => l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
          const rows = r.lines.filter((l) => !/^\s*\|?[\s:|-]+\|?\s*$/.test(l)).map(cells);
          const head = /^\s*\|?[\s:|-]+\|?\s*$/.test(r.lines[1] ?? '') ? rows.shift() : undefined;
          return (
            <div key={key} className="b-table b-text-table scroll-x">
              <table>
                {head && <thead><tr>{head.map((c, j) => <th key={j}><Inline text={c} /></th>)}</tr></thead>}
                <tbody>{rows.map((row, j) => <tr key={j}>{row.map((c, n) => <td key={n}><Inline text={c} /></td>)}</tr>)}</tbody>
              </table>
            </div>
          );
        }
        if (r.kind === 'ul')
          return (
            <ul key={key}>
              {r.lines.map((l, j) => (
                <li key={j}>
                  <Inline text={l.replace(/^[-•*]\s/, '')} />
                </li>
              ))}
            </ul>
          );
        // шаги по порядку: «1. …», «2. …» — каждый с новой строки, а не одной строкой
        if (r.kind === 'ol')
          return (
            <ol key={key}>
              {r.lines.map((l, j) => (
                <li key={j}>
                  <Inline text={l.replace(/^\d+[.)]\s/, '')} />
                </li>
              ))}
            </ol>
          );
        // строки, разделённые одним Enter, так и идут с новой строки — не сливаются в сплошной текст
        return (
          <p key={key}>
            {r.lines.map((l, j) => (
              <Fragment key={j}>
                {j > 0 && <br />}
                <Inline text={l} />
              </Fragment>
            ))}
          </p>
        );
      }))))}
    </div>
  );
}

/* ───────────── галерея ───────────── */

/** Просмотр картинки во весь экран — общий просмотрщик (приближается щипком, колесом и двойным щелчком). Один и тот же в отчёте, у виджета на графе и в окне «Медиа». */
export function Lightbox({ items, index, onIndex, pen }: { items: MediaRef[]; index: number | null; onIndex: (i: number | null) => void; pen?: boolean }) {
  return <Viewer items={items} index={index} onIndex={onIndex} pen={pen} />;
}

function Gallery({ b }: { b: Extract<Block, { type: 'gallery' }> }) {
  const [zoom, setZoom] = useState<number | null>(null);
  // «Обвести» из меню правой кнопки: картинка раскрывается уже с маркером в руке
  const [pen, setPen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const onPen = (e: Event) => {
      const i = Array.from(el.children).findIndex((x) => x.contains(e.target as Node));
      if (i < 0) return;
      e.stopPropagation();
      setPen(true);
      setZoom(i);
    };
    el.addEventListener(PEN_EVENT, onPen);
    return () => el.removeEventListener(PEN_EVENT, onPen);
  }, []);
  // незнакомый вид (в старых отчётах мог быть выдуманный) показываем как обычный, а не картинками одна под другой
  const layout = b.layout && ['hero', 'grid', 'strip', 'float'].includes(b.layout) ? b.layout : b.items.length === 1 ? 'hero' : 'grid';
  // Лента: видно, что её можно листать, — края тают, а под мышкой появляются стрелки (30.11). Раньше полоса прокрутки была
  // спрятана, и понять, что справа есть ещё кадры, можно было только по обрезанной картинке.
  const t = useT();
  const strip = useRef<HTMLDivElement>(null);
  const [edge, setEdge] = useState({ l: false, r: false });
  useEffect(() => {
    const el = strip.current;
    if (layout !== 'strip' || !el) return;
    const see = () => {
      const l = el.scrollLeft > 6;
      const r = el.scrollLeft + el.clientWidth < el.scrollWidth - 6;
      setEdge((old) => (old.l === l && old.r === r ? old : { l, r }));
    };
    see();
    el.addEventListener('scroll', see, { passive: true });
    const ro = new ResizeObserver(see);
    ro.observe(el);
    for (const c of Array.from(el.children)) ro.observe(c);
    return () => {
      el.removeEventListener('scroll', see);
      ro.disconnect();
    };
  }, [layout, b.items.length]);
  const page = (dir: 1 | -1) => strip.current?.scrollBy({ left: dir * strip.current.clientWidth * 0.8, behavior: 'smooth' });
  const body = (
      <div
        ref={(el) => {
          wrap.current = el;
          strip.current = layout === 'strip' ? el : null;
        }}
        className={`b-gallery b-gallery-${layout}`}
        data-n={b.items.length}
        data-pen=""
      >
        {b.items.map((it, i) => (
          // Видео в галерее — тот же плеер, что у отдельного видео: без звука, без автозапуска, с рабочим «на весь экран».
          // Нажатие на него не открывает просмотр кадра — иначе не попасть по кнопкам плеера.
          <figure
            key={it.src}
            className={isVideoSrc(it.src) ? 'is-video' : undefined}
            onClick={isVideoSrc(it.src) ? undefined : () => (setPen(false), setZoom(i))}
            // «плавают»: у каждой картинки своя величина и свой ход — по её имени, чтобы при обновлении не прыгали
            style={layout === 'float' ? ({ '--w': Math.round(150 + hash01(it.src) * 110), '--d': hash01(`${it.src}d`).toFixed(2), '--r': (hash01(`${it.src}r`) * 2.4 - 1.2).toFixed(2), '--x': Math.round(hash01(`${it.src}x`) * 14 - 7) } as CSSProperties) : undefined}
          >
            {isVideoSrc(it.src) ? (
              <VideoPlayer src={`${media(it.src)}#t=0.1`} tile />
            ) : (
              <img
                src={media(it.src)}
                alt={it.caption ?? ''}
                loading="lazy"
                draggable={false}
                // мелкую картинку не растягиваем шире её настоящего размера — иначе она мылится (замечание «дешёвые скриншоты»)
                onLoad={(e) => {
                  const img = e.currentTarget;
                  if (img.naturalWidth && img.naturalWidth < img.clientWidth) Object.assign(img.style, { maxWidth: `${img.naturalWidth}px`, marginInline: "auto" });
                }}
              />
            )}
            {it.caption && <figcaption>{it.caption}</figcaption>}
          </figure>
        ))}
      </div>
  );
  return (
    <>
      {layout === 'strip' ? (
        <div className={`b-strip${edge.l ? ' can-l' : ''}${edge.r ? ' can-r' : ''}`}>
          {body}
          {edge.l && (
            <button type="button" className="b-strip-nav is-prev" onClick={() => page(-1)} aria-label={t('Листать назад', 'Scroll back')}>
              <Icon name="left" size={17} stroke={2} />
            </button>
          )}
          {edge.r && (
            <button type="button" className="b-strip-nav is-next" onClick={() => page(1)} aria-label={t('Листать дальше', 'Scroll on')}>
              <Icon name="right" size={17} stroke={2} />
            </button>
          )}
        </div>
      ) : (
        body
      )}
      <Lightbox items={b.items} index={zoom} onIndex={setZoom} pen={pen} />
    </>
  );
}

/* ───────────── видео ───────────── */

/** Плеер — в VideoPlayer.tsx: свой пульт и «на всё окно» через верхний слой страницы (так работает и в панели приложения Claude). */
function Video({ b }: { b: Extract<Block, { type: 'video' }> }) {
  return (
    <figure className="b-video">
      <VideoPlayer src={media(b.src)} poster={b.poster ? media(b.poster) : undefined} />
      {b.caption && <figcaption>{b.caption}</figcaption>}
    </figure>
  );
}

/** Плеер с рабочим «на весь экран»: один и тот же у отдельного видео и у видео в галерее и ленте. */
/* ───────────── рисунок кодом ───────────── */

const ART_BASE =
  '<style>:host{display:block}svg{display:block;width:100%;height:auto;max-width:100%}*{box-sizing:border-box}' +
  '@media (prefers-reduced-motion: reduce){*{animation:none!important;transition:none!important}}</style>';

/**
 * Рисунок — картинка, а не программа. Убираем всё, что может выполниться или увести со страницы:
 * скрипты и вложенные страницы, обработчики событий, ссылки и адреса (кроме якорей внутри рисунка),
 * анимацию, которая подменяет адрес. Проверка «начинается с javascript:» обходится табуляцией внутри слова,
 * поэтому адреса не проверяем, а убираем целиком.
 */
/* Возвращает не текст, а сами проверенные узлы: их кладут на страницу как есть. Раньше результат снова превращался в текст
   и разбирался второй раз — при втором разборе хитрая разметка могла собраться иначе, чем при проверке, и пронести код (обзор 30.11). */
function artClean(html: string): DocumentFragment {
  const t = document.createElement('template');
  t.innerHTML = html;
  t.content.querySelectorAll('script, iframe, frame, frameset, object, embed, form, base, meta, link, foreignObject, template, noscript, noembed, noframes, plaintext, xmp, math, portal').forEach((el) => el.remove());
  t.content.querySelectorAll('animate, set, animateTransform, animateMotion').forEach((el) => {
    if (/href|src|action/i.test(el.getAttribute('attributeName') ?? '')) el.remove();
  });
  t.content.querySelectorAll('*').forEach((el) => {
    for (const a of [...el.attributes]) {
      const name = a.name.toLowerCase();
      const v = a.value.trim();
      // ссылка в рисунке нажимается: веб-адрес открывается в новой вкладке, «#/b/<id>» — пузырь здесь же.
      // Остальные адреса (javascript:, data: и т. п.) по-прежнему вырезаются.
      const link = el.tagName === 'A' && name === 'href' && (/^https?:\/\/[^\s"'<>]+$/i.test(v) || /^#\/b\/[\w-]+$/.test(v));
      if (name.startsWith('on')) el.removeAttribute(a.name);
      else if (/^(href|xlink:href|src|action|formaction|srcdoc|data)$/.test(name) && !/^#[\w-]*$/.test(v) && !link) el.removeAttribute(a.name);
    }
    if (el.tagName === 'A') {
      el.removeAttribute('target');
      el.removeAttribute('rel');
      if (/^https?:/i.test(el.getAttribute('href') ?? '')) {
        el.setAttribute('target', '_blank');
        el.setAttribute('rel', 'noopener noreferrer');
      }
    }
  });
  return t.content;
}
/** Кладёт рисунок в свою «тень»: общий стиль и проверенные узлы, без повторного разбора текста. */
function artMount(root: ShadowRoot, html: string) {
  root.innerHTML = ART_BASE;
  root.append(artClean(html));
}

export function Art({ b }: { b: Extract<Block, { type: 'art' }> }) {
  const host = useRef<HTMLDivElement>(null);
  // html: null — файл не загрузился
  const [got, setGot] = useState<{ src: string; html: string | null } | null>(null);
  useEffect(() => {
    if (b.html || !b.src) return;
    const src = b.src;
    let stale = false;
    fetch(media(src))
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
      .then((html) => {
        if (!stale) setGot({ src, html });
      })
      .catch(() => {
        if (!stale) setGot({ src, html: null });
      });
    return () => {
      stale = true;
    };
  }, [b.html, b.src]);
  const loaded = !b.html && got && got.src === b.src ? got : null;
  const html = b.html || loaded?.html || null;
  const failed = !!loaded && loaded.html === null;
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    // StrictMode запускает эффект дважды: тень заводим один раз.
    const root = el.shadowRoot ?? el.attachShadow({ mode: 'open' });
    // Не загрузилось — пропускаем наружу обычное содержимое (надпись ниже).
    if (failed || !html) root.innerHTML = failed ? '<slot></slot>' : '';
    else artMount(root, html);
  }, [html, failed]);
  return (
    <figure>
      <div className="b-art" ref={host}>
        {failed && <span className="b-art-fail">{document.documentElement.lang === 'en' ? 'The picture did not load' : 'Рисунок не загрузился'}</span>}
      </div>
      {b.caption && <figcaption>{b.caption}</figcaption>}
    </figure>
  );
}

/* ───────────── аудио ───────────── */

function Audio({ b }: { b: Extract<Block, { type: 'audio' }> }) {
  return <AudioPlayer src={b.src} caption={b.caption} transcript={b.transcript} />;
}

/* ───────────── хронология ───────────── */

function Timeline({ b }: { b: Extract<Block, { type: 'timeline' }> }) {
  return (
    <ol className="b-timeline">
      {b.items.map((it, i) => (
        <li key={i} data-state={it.state ?? 'done'}>
          <span className="b-tl-time">{it.at ? (/^\d\d:\d\d$/.test(it.at) ? it.at : fmtTime(it.at)) : ''}</span>
          <span className="b-tl-dot" />
          <div className="b-tl-body">
            <b className="selectable">{it.title}</b>
            {it.text && (
              <p className="selectable">
                <Inline text={it.text} />
              </p>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}

/* ───────────── схема со стрелками ───────────── */

function Diagram({ b }: { b: Extract<Block, { type: 'diagram' }> }) {
  const CW = 166;
  const RH = 94;
  const NW = 146;
  const NH = 60;
  const cols = Math.max(...b.nodes.map((n) => n.col)) + 1;
  const rows = Math.max(...b.nodes.map((n) => n.row)) + 1;
  const W = cols * CW;
  const H = rows * RH;
  const pos = (n: { col: number; row: number }) => ({ x: n.col * CW + CW / 2, y: n.row * RH + RH / 2 });
  const byId = new Map(b.nodes.map((n) => [n.id, n]));
  const uid = useMemo(() => `ar-${b.id.replace(/[^a-z0-9]/gi, '')}`, [b.id]);
  return (
    <div className="b-diagram scroll-x">
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', minWidth: Math.min(W, 440), maxWidth: W * 1.1 }} role="img">
        <defs>
          <marker id={uid} viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M1 1.500 8.500 5 1 8.500" fill="none" stroke="context-stroke" strokeWidth="1.800" strokeLinecap="round" strokeLinejoin="round" />
          </marker>
        </defs>
        {b.edges.map((e, i) => {
          const a = byId.get(e.from);
          const c = byId.get(e.to);
          if (!a || !c) return null;
          const p = pos(a);
          const q = pos(c);
          const dx = q.x - p.x;
          const dy = q.y - p.y;
          let x1: number, y1: number, x2: number, y2: number, d: string;
          if (Math.abs(dx) >= Math.abs(dy) && dx !== 0) {
            const sgn = Math.sign(dx);
            x1 = p.x + (sgn * NW) / 2;
            y1 = p.y;
            x2 = q.x - (sgn * NW) / 2 - sgn * 3;
            y2 = q.y;
            const mx = (x1 + x2) / 2;
            d = `M${x1} ${y1} C${mx} ${y1} ${mx} ${y2} ${x2} ${y2}`;
          } else {
            const sgn = Math.sign(dy) || 1;
            x1 = p.x;
            y1 = p.y + (sgn * NH) / 2;
            x2 = q.x;
            y2 = q.y - (sgn * NH) / 2 - sgn * 3;
            const my = (y1 + y2) / 2;
            d = `M${x1} ${y1} C${x1} ${my} ${x2} ${my} ${x2} ${y2}`;
          }
          const lx = (x1 + x2) / 2;
          const ly = (y1 + y2) / 2;
          return (
            <g key={i} className="b-dg-edge">
              <path d={d} markerEnd={`url(#${uid})`} strokeDasharray={e.dashed ? '4 5' : undefined} />
              {e.label && (
                <>
                  <rect x={lx - e.label.length * 3.4 - 7} y={ly - 10} width={e.label.length * 6.8 + 14} height={20} rx={10} />
                  <text x={lx} y={ly + 3.8}>
                    {e.label}
                  </text>
                </>
              )}
            </g>
          );
        })}
        {b.nodes.map((n) => {
          const p = pos(n);
          return (
            <g key={n.id} className={`b-dg-node tone-${n.tone ?? 'plain'}`} transform={`translate(${p.x - NW / 2} ${p.y - NH / 2})`}>
              <rect width={NW} height={NH} rx={16} />
              <text x={NW / 2} y={n.sub ? 25 : NH / 2 + 5} className="b-dg-label">
                {n.label}
              </text>
              {n.sub && (
                <text x={NW / 2} y={43} className="b-dg-sub">
                  {n.sub}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

/* ───────────── таблица сравнения ───────────── */

function Table({ b }: { b: Extract<Block, { type: 'table' }> }) {
  const t = useT();
  return (
    <div className="b-table-wrap">
      <div className="b-table scroll-x">
        <table className="selectable">
          <thead>
            <tr>
              {b.columns.map((c, i) => (
                <th key={i} className={b.pick === i ? 'pick' : ''}>
                  {c}
                  {b.pick === i && <em>{t('советую', 'pick')}</em>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {b.rows.map((r, i) => (
              <tr key={i}>
                {r.map((c, j) => (
                  <td key={j} className={b.pick === j ? 'pick' : ''}>
                    <Inline text={c} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {b.verdict && (
        <p className="b-verdict selectable">
          <Icon name="check" size={16} stroke={2.2} />
          <span>
            <Inline text={b.verdict} />
          </span>
        </p>
      )}
    </div>
  );
}

/* ───────────── цифры и мини-графики ───────────── */

function Spark({ data }: { data: number[] }) {
  const max = Math.max(...data);
  const min = Math.min(...data);
  const pts = data.map((v, i) => `${(i / (data.length - 1)) * 100},${28 - ((v - min) / (max - min || 1)) * 24}`).join(' ');
  return (
    <svg className="b-spark" viewBox="0 -2 100 34" preserveAspectRatio="none">
      <polyline points={pts} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function Stats({ b }: { b: Extract<Block, { type: 'stats' }> }) {
  return (
    <div className="b-stats" data-n={b.items.length}>
      {b.items.map((it, i) => (
        <div key={i} className="b-stat">
          <span className="b-stat-value">{it.value}</span>
          <span className="b-stat-label">{it.label}</span>
          {it.note && <span className="b-stat-note">{it.note}</span>}
          {it.spark && <Spark data={it.spark} />}
        </div>
      ))}
    </div>
  );
}

function Chart({ b }: { b: Extract<Block, { type: 'chart' }> }) {
  const max = Math.max(...b.series.map((s) => s.value));
  return (
    <figure className="b-chart">
      {b.series.map((s, i) => (
        <div key={i} className={`b-chart-row${s.accent ? ' accent' : ''}`}>
          <span className="b-chart-label">{s.label}</span>
          <span className="b-chart-bar">
            <motion.i initial={{ width: 0 }} whileInView={{ width: `${(s.value / max) * 100}%` }} viewport={{ once: true }} transition={{ type: 'spring', stiffness: 90, damping: 18, delay: i * 0.05 }} />
          </span>
          <span className="b-chart-value">
            {String(s.value).replace('.', ',')}
            {b.unit ? (/^[\p{L}]/u.test(b.unit) ? `\u00a0${b.unit}` : b.unit) : ''}
          </span>
          {s.note && <span className="b-chart-note">{s.note}</span>}
        </div>
      ))}
      {b.caption && (
        <figcaption className="selectable">
          <Inline text={b.caption} />
        </figcaption>
      )}
    </figure>
  );
}

/* ───────────── источники ───────────── */

function Sources({ b }: { b: Extract<Block, { type: 'sources' }> }) {
  return (
    <div className="b-sources">
      {b.items.map((s) => {
        let host = s.site;
        try {
          host = host ?? new URL(s.url).hostname.replace(/^www\./, '');
        } catch {
          /* оставляем как есть */
        }
        return (
          <a key={s.url} className="b-source" href={s.url} target="_blank" rel="noreferrer">
            <span className="b-source-ico" style={{ ['--h' as string]: Math.round(hash01(host ?? s.url) * 360) }}>
              {(host ?? '?').charAt(0).toUpperCase()}
            </span>
            <span className="b-source-body">
              <b>{s.title}</b>
              {s.note && <span>{s.note}</span>}
              <em>{host}</em>
            </span>
            <Icon name="external" size={15} className="b-source-go" />
          </a>
        );
      })}
    </div>
  );
}

/* ───────────── файлы и diff ───────────── */

function Files({ b }: { b: Extract<Block, { type: 'files' }> }) {
  const sign = { added: '+', modified: '~', removed: '−' } as const;
  return (
    <ul className="b-files selectable">
      {b.items.map((f) => (
        <li key={f.path} data-change={f.change}>
          <i>{sign[f.change]}</i>
          <FilePath p={f.path} quiet={f.change === 'removed'} />
          {f.note && <span>{f.note}</span>}
        </li>
      ))}
    </ul>
  );
}

function Diff({ b }: { b: Extract<Block, { type: 'diff' }> }) {
  return (
    <figure className="b-diff">
      <header>
        <Icon name="file" size={14} />
        <FilePath p={b.file} quiet />
      </header>
      <pre className="scroll-x selectable">
        {b.lines.map((l, i) => {
          const kind = l.startsWith('+') ? 'add' : l.startsWith('-') ? 'del' : l.startsWith('@') ? 'hunk' : 'ctx';
          return (
            <span key={i} className={`b-diff-${kind}`}>
              <i>{kind === 'add' ? '+' : kind === 'del' ? '−' : ' '}</i>
              {kind === 'ctx' || kind === 'hunk' ? l.replace(/^ /, '') : l.slice(1)}
              {'\n'}
            </span>
          );
        })}
      </pre>
      {b.caption && <figcaption>{b.caption}</figcaption>}
    </figure>
  );
}

function WasNow({ b }: { b: Extract<Block, { type: 'wasnow' }> }) {
  const t = useT();
  return (
    <div className="b-wasnow selectable">
      <div className="was">
        <label>{t('Было', 'Was')}</label>
        <p>
          <Inline text={b.was} />
        </p>
      </div>
      <span className="b-wasnow-arrow">
        <Icon name="right" size={18} stroke={2} />
      </span>
      <div className="now">
        <label>{t('Стало', 'Now')}</label>
        <p>
          <Inline text={b.now} />
        </p>
      </div>
      <div className="why">
        <label>{t('Почему', 'Why')}</label>
        <p>
          <Inline text={b.why} />
        </p>
      </div>
    </div>
  );
}

function Checklist({ b }: { b: Extract<Block, { type: 'checklist' }> }) {
  const t = useT();
  const lang = useStore((s) => s.settings.lang);
  const bubbles = useStore((s) => s.data.graph?.bubbles);
  const items = b.items.map((it) => {
    const live = liveItem(it.text, bubbles);
    return live ? { ...it, live, done: live.status === 'done', note: liveNote(live, lang) } : { ...it, live: null };
  });
  const done = items.filter((i) => i.done).length;
  const p = done / (items.length || 1);
  return (
    <div className="b-check">
      <div className="b-check-head">
        <svg viewBox="0 0 36 36" width="34" height="34">
          <circle cx="18" cy="18" r="15" fill="none" stroke="var(--fill-2)" strokeWidth="4" />
          <circle cx="18" cy="18" r="15" fill="none" stroke="var(--ok)" strokeWidth="4" strokeLinecap="round" strokeDasharray={`${p * 94.25} 94.25`} transform="rotate(-90 18 18)" />
        </svg>
        <span>
          <b>
            {done} {t('из', 'of')} {items.length}
          </b>{' '}
          {t('сделано', 'done')}
        </span>
      </div>
      <ul className="selectable">
        {items.map((it, i) => (
          <li key={i} className={`${it.done ? 'done' : ''}${it.live ? ' live' : ''}`}>
            <i>{it.done && <Icon name="check" size={12} stroke={2.6} />}</i>
            <span>
              <Inline text={it.text} />
              {it.note && (
                <em>
                  <Inline text={it.note} />
                </em>
              )}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ───────────── «нужно от тебя» ───────────── */

function Needs({ b, bubbleId, comments }: { b: Extract<Block, { type: 'needs' }>; bubbleId: string; comments: Comment[] }) {
  const t = useT();
  const shot = useStore((s) => s.shot);
  const lang = useStore((s) => s.settings.lang);
  const bubbles = useStore((s) => s.data.graph?.bubbles);
  // свой ответ на вопрос — черновиком (решение 242)
  const [draft, setDraft] = useDraft<Record<string, string>>(`answers:${bubbleId}`, {});
  const [busy, setBusy] = useState<string | null>(null);
  const answer = async (id: string, text: string) => {
    if (!text.trim()) return;
    setBusy(id);
    try {
      await actions.comment(bubbleId, text.trim(), { blockId: b.id, answerTo: id });
      setDraft((d) => ({ ...d, [id]: '' }));
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="b-needs">
      <div className="b-needs-head">
        <Persona mood="waiting" size={46} still={shot} />
        <div>
          <b>{t('Нужно от тебя', 'Needs you')}</b>
          <span>{t('Ответь здесь — я прочитаю при следующем сообщении в чате.', "Answer here — I'll read it with your next chat message.")}</span>
        </div>
      </div>
      <ol>
        {b.items.map((q, i) => {
          const given = comments.filter((c) => answersOf(c).includes(q.id) && c.author === 'user');
          const last = given[given.length - 1];
          return (
            <li key={q.id} className={last ? 'answered' : ''}>
              <span className="b-needs-n">{last ? <Icon name="check" size={13} stroke={2.6} /> : i + 1}</span>
              <div className="b-needs-q">
                <p className="selectable">
                  <Inline text={q.question} />
                </p>
                {q.hint && <span className="b-needs-hint selectable">{q.hint}</span>}
                {last ? (
                  <div className="b-needs-answer selectable">
                    <span>{last.text}</span>
                    <em>{last.read ? t('Claude прочитал', 'Claude has read it') : t('ждёт, пока Claude прочитает', 'waiting for Claude to read')}</em>
                  </div>
                ) : (
                  <>
                    {q.options && (
                      <div className="b-needs-options">
                        {q.options.map((o) => {
                          // Вариант, записанный ссылкой на пузырь, живёт вместе с этим пузырём:
                          // если тот уже принят или снят, вариант сам гаснет и объясняет почему.
                          const live = liveItem(o, bubbles);
                          const label = live ? /^\[([^\]]+)\]/.exec(o.trim())![1] : o;
                          if (live?.archived)
                            return (
                              <span key={o} className="b-needs-gone" title={liveNote(live, lang)}>
                                <s>{label}</s>
                                <em>{liveNote(live, lang)}</em>
                              </span>
                            );
                          return (
                            <button key={o} disabled={busy === q.id} onClick={() => answer(q.id, label)}>
                              {label}
                              {live && <StatusGlyph status={live.status} size={13} />}
                            </button>
                          );
                        })}
                      </div>
                    )}
                    <form
                      className="b-needs-form"
                      onSubmit={(e) => {
                        e.preventDefault();
                        void answer(q.id, draft[q.id] ?? '');
                      }}
                    >
                      <input value={draft[q.id] ?? ''} onChange={(e) => setDraft((d) => ({ ...d, [q.id]: e.target.value }))} placeholder={q.options ? t('или свой вариант…', 'or your own…') : t('Ответ…', 'Answer…')} />
                      <button type="submit" disabled={!(draft[q.id] ?? '').trim() || busy === q.id} aria-label={t('Отправить', 'Send')}>
                        <Icon name="up" size={15} stroke={2.4} />
                      </button>
                    </form>
                  </>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/* ───────────── состояния персонажа ───────────── */

function PersonaStates() {
  const t = useT();
  const shot = useStore((s) => s.shot);
  const moods: [Mood, string, string][] = [
    ['idle', t('Спокоен', 'Idle'), t('дышит и моргает', 'breathes and blinks')],
    ['thinking', t('Думает', 'Thinking'), t('блики уходят вверх', 'glints drift up')],
    ['working', t('Работает', 'Working'), t('блики-штрихи, бежит дуга', 'dash glints, running arc')],
    ['done', t('Готово', 'Done'), t('блики улыбаются', 'glints smile')],
    ['waiting', t('Ждёт тебя', 'Waiting for you'), t('наклоняется навстречу', 'leans toward you')],
    ['problem', t('Нашёл проблему', 'Found a problem'), t('один блик прищурен', 'one glint squints')],
  ];
  return (
    <div className="b-persona">
      {moods.map(([m, name, note]) => (
        <div key={m}>
          <Persona mood={m} size={72} still={shot} />
          <b>{name}</b>
          <span>{note}</span>
        </div>
      ))}
    </div>
  );
}

/* ───────────── диспетчер ───────────── */

/**
 * Живой образец с ручками. Рисунок тот же, что у блока art (чистится так же, кода в нём нет), а ручки меняют его CSS-переменные:
 * ручка `blur` ставит на рисунок `--blur: 18px`, рисунок берёт `var(--blur)`. Покрутил — видно сразу, без похода к Claude.
 * «Взять» отправляет Claude точные числа комментарием к этой части. Словами «чуть больше размытия» больше объяснять не нужно.
 */
const knobCss = (k: Knob, v: number | string) => (typeof v === 'number' ? `${v}${k.unit ?? ''}` : String(v));
const knobShow = (k: Knob, v: number | string) => {
  if (k.options) return k.options.find((o) => o.value === v)?.label ?? String(v);
  const n = typeof v === 'number' ? v : Number(v);
  const digits = (String(k.step ?? 1).split('.')[1] ?? '').length;
  return `${n.toFixed(digits).replace('.', ',')}${k.unit ? ` ${k.unit}` : ''}`;
};

// Где стоят ручки и отправлены ли они — живёт дольше самого блока: после «Взять» отчёт перестраивается, и ручки не должны отскочить.
const tuneMemory = new Map<string, { vals: Record<string, number | string>; sent: string | null }>();

/* Живая мини-программа: страничка в песочнице (общий механизм — PlayFrame). Итог `ekran.take` ложится комментарием к пузырю,
   как «Взять» у образца с ручками. */
/** Живой кусок настоящего Экрана в отчёте (решение 254): песочница на копии данных — трогаешь, твои задачи не меняются. */
function Live({ b }: { b: Extract<Block, { type: 'live' }> }) {
  const ok = /^http:\/\/(localhost|127\.0\.0\.1):\d+\//.test(b.src);
  if (!ok) return null;
  return (
    <figure className="b-live">
      <iframe src={b.src} title={b.caption ?? 'Экран'} loading="lazy" style={{ height: b.height ?? 440 }} />
      {b.caption && <figcaption>{b.caption}</figcaption>}
    </figure>
  );
}

/** Кусок Экрана (решение 292, пользователь 01.12.2026: «есть дизайн пузырька — возьми его как есть, а не примерно; и не засовывай окно с экраном»):
 *  в ответе стоят только названные пузыри — тем же кодом, что на графе, без панелей, кнопок и остальных пузырей. Только смотреть: данные не пишет. */
function Piece({ b }: { b: Extract<Block, { type: 'piece' }> }) {
  const t = useT();
  return (
    <figure className="piece">
      <iframe className="piece-frame" title={b.caption || t('Кусок Экрана', 'A piece of Ekran')} src={b.part ? `/?shot=1&embed=1&part=${encodeURIComponent(b.part)}#/` : `/?shot=1&embed=1&only=${(b.bubbles ?? []).map(encodeURIComponent).join(',')}#/`} style={{ height: b.height ?? (b.part === 'my-claude' ? 640 : b.part === 'brand' ? 76 : b.part === 'action-plate' ? 170 : b.part === 'audio-menu' ? 270 : b.part === 'group-accept' ? 340 : b.part === 'file-links' ? 150 : 260) }} tabIndex={-1} />
      {b.caption && <figcaption className="play-cap">{b.caption}</figcaption>}
    </figure>
  );
}

function Play({ b, bubbleId }: { b: Extract<Block, { type: 'play' }>; bubbleId: string }) {
  const t = useT();
  const [sent, setSent] = useState<string | null>(null);
  return (
    <figure className="play">
      {/* «app:…» — не рисунок, а сам Экран в окошке (пользователь, 01.12.2026: «покажи буквально в моём интерфейсе, а не примерный
          макет»): новая функция стоит за флагом ?try=…, окошко открывает настоящий экран с этим флагом в режиме снимка (данные не пишет) */}
      {b.src.startsWith('app:') ? (
        <iframe className="play-app" title={b.caption || t('Экран', 'Ekran')} src={`/?shot=1&embed=1&${b.src.slice(4).replace(/^[?&]/, '')}`} style={{ height: b.height ?? 520 }} />
      ) : (
      <PlayFrame
        url={media(b.src)}
        title={b.caption || t('Мини-программа', 'Mini-app')}
        height={b.height ?? 420}
        missing={t('Мини-программа не открылась', 'The mini-app did not open')}
        onTake={async (text) => {
          await actions.comment(bubbleId, text, { blockId: b.id, via: 'play' }); // пометка: слова пришли кнопкой из сценки, а не набраны человеком
          setSent(text);
        }}
      />
      )}
      {(b.caption || sent) && (
        <figcaption className="play-cap">
          {sent ? <span className="play-sent">{t('Отправлено Claude', 'Sent to Claude')}</span> : null}
          {b.caption}
        </figcaption>
      )}
    </figure>
  );
}

function Tune({ b, bubbleId }: { b: Extract<Block, { type: 'tune' }>; bubbleId: string }) {
  const t = useT();
  const host = useRef<HTMLDivElement>(null);
  const start = useMemo(() => Object.fromEntries(b.knobs.map((k) => [k.name, k.value])), [b.knobs]);
  const memKey = `${bubbleId}/${b.id}`;
  const [vals, setVals] = useState<Record<string, number | string>>(() => tuneMemory.get(memKey)?.vals ?? start);
  const [replay, setReplay] = useState(0);
  const [sent, setSent] = useState<string | null>(() => tuneMemory.get(memKey)?.sent ?? null);
  useEffect(() => {
    tuneMemory.set(memKey, { vals, sent });
  }, [memKey, vals, sent]);
  const [got, setGot] = useState<{ src: string; html: string | null } | null>(null);
  // Claude прислал новый образец (другие ручки) — старые значения к нему не подходят
  const knobKey = b.knobs.map((k) => `${k.name}:${k.value}`).join('|');
  const knobWas = useRef(knobKey);
  useEffect(() => {
    if (knobWas.current === knobKey) return;
    knobWas.current = knobKey;
    setVals(start);
    setSent(null);
  }, [knobKey, start]);
  useEffect(() => {
    if (b.html || !b.src) return;
    const src = b.src;
    let stale = false;
    fetch(media(src))
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
      .then((html) => !stale && setGot({ src, html }))
      .catch(() => !stale && setGot({ src, html: null }));
    return () => {
      stale = true;
    };
  }, [b.html, b.src]);
  const html = b.html || (got && got.src === b.src ? got.html : null);
  const moving = !!html && /animation|transition/.test(html);
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const root = el.shadowRoot ?? el.attachShadow({ mode: 'open' });
    if (html) artMount(root, html);
    else root.innerHTML = '';
  }, [html, replay]);
  // переменные стоят на самом рисунке и наследуются внутрь его тени
  const style = Object.fromEntries(b.knobs.map((k) => [`--${k.name}`, knobCss(k, vals[k.name] ?? k.value)])) as CSSProperties;
  const changed = b.knobs.filter((k) => vals[k.name] !== start[k.name]);
  const take = async () => {
    const text = `${t('Взял', 'Took')}: ${b.knobs.map((k) => `${k.label} (--${k.name}) — ${knobShow(k, vals[k.name] ?? k.value)}${vals[k.name] !== start[k.name] ? ` (${t('было', 'was')} ${knobShow(k, start[k.name])})` : ''}`).join(', ')}`;
    await actions.comment(bubbleId, text, { blockId: b.id, via: 'play' }); // пометка: слова пришли кнопкой из сценки, а не набраны человеком
    setSent(new Date().toISOString());
  };
  return (
    <figure className="b-tune">
      <div className="b-art b-tune-art" ref={host} style={style} />
      <div className="b-tune-knobs">
        {b.knobs.map((k) => {
          const v = vals[k.name] ?? k.value;
          const dirty = v !== start[k.name];
          return (
            <label key={k.name} className={`b-tune-row${dirty ? ' is-dirty' : ''}`}>
              <span className="b-tune-label">{k.label}</span>
              {k.options ? (
                <span className="b-tune-opts" role="radiogroup" aria-label={k.label}>
                  {k.options.map((o) => (
                    <button key={String(o.value)} type="button" role="radio" aria-checked={v === o.value} onClick={() => setVals((x) => ({ ...x, [k.name]: o.value }))}>
                      {o.label}
                    </button>
                  ))}
                </span>
              ) : (
                <>
                  <input
                    type="range"
                    min={k.min}
                    max={k.max}
                    step={k.step ?? 1}
                    value={Number(v)}
                    onChange={(e) => {
                      // значение берём сразу: в отложенной функции событие уже пустое
                      const n = Number(e.currentTarget.value);
                      setVals((x) => ({ ...x, [k.name]: n }));
                    }}
                    onDoubleClick={() => setVals((x) => ({ ...x, [k.name]: start[k.name] }))}
                    aria-label={k.label}
                    // сколько полосы залито цветом — для своего вида ползунка (как громкость в плеерах)
                    style={{ ['--v' as string]: `${(((Number(v) - Number(k.min ?? 0)) / (Number(k.max ?? 100) - Number(k.min ?? 0) || 1)) * 100).toFixed(1)}%` }}
                  />
                  <span className="b-tune-val">{knobShow(k, v)}</span>
                </>
              )}
            </label>
          );
        })}
      </div>
      <div className="b-tune-acts">
        <button type="button" className="btn primary" onClick={() => void take()} title={t('Отправить Claude эти значения', 'Send these values to Claude')}>
          <Icon name="check" size={15} stroke={2.4} />
          {t('Взять', 'Take')}
        </button>
        {changed.length > 0 && (
          <button type="button" className="btn" onClick={() => setVals(start)}>
            {t('Сбросить', 'Reset')}
          </button>
        )}
        {moving && (
          <button type="button" className="btn" onClick={() => setReplay((n) => n + 1)} title={t('Показать движение ещё раз', 'Play the motion again')}>
            <Icon name="play" size={14} stroke={2.2} />
            {t('Ещё раз', 'Again')}
          </button>
        )}
        <span className="b-tune-note">{sent ? t('Отправлено Claude', 'Sent to Claude') : changed.length ? `${t('изменено', 'changed')}: ${changed.length}` : t('Двойное нажатие на ползунок — вернуть как было', 'Double-click a slider to reset it')}</span>
      </div>
      {b.caption && <figcaption>{b.caption}</figcaption>}
    </figure>
  );
}

export function BlockView(p: { block: Block; bubbleId: string; comments: Comment[] }) {
  const place = useMemo(() => ({ bubbleId: p.bubbleId, blockId: p.block.id }), [p.bubbleId, p.block.id]);
  return (
    <MarkPlace.Provider value={place}>
      <BlockBody {...p} />
    </MarkPlace.Provider>
  );
}

function BlockBody({ block, bubbleId, comments }: { block: Block; bubbleId: string; comments: Comment[] }) {
  switch (block.type) {
    case 'text':
      return <Text md={block.md} />;
    case 'answer':
      return (
        <div className="b-answer selectable">
          {/* рассчитан на несколько слов; длинному тексту буквы уменьшаем, чтобы он не занял весь экран */}
          <p className={block.text.length > 70 ? 'is-long' : block.text.length > 34 ? 'is-mid' : undefined}>{block.text}</p>
          {block.note && (
            <span>
              <Inline text={block.note} />
            </span>
          )}
        </div>
      );
    case 'compare': {
      // Всегда доска сравнения (решение 21D): простой шторки больше нет. Старое «до / после» — те же две картинки на доске.
      const list = block.items?.length ? block.items : [block.before, block.after].flatMap((x, k) => (x?.src ? [{ ...x, label: x.label ?? (document.documentElement.lang === 'en' ? (k ? 'After' : 'Before') : k ? 'Стало' : 'Было') }] : []));
      return list.length >= 2 ? <CompareBoard items={list} caption={block.caption} focus={block.focus} by={block.by} /> : null;
    }
    case 'pano':
      return Array.isArray(block.items) && block.items.length ? <Pano items={block.items} caption={block.caption} look={block.look} /> : null;
    case 'gallery':
      return <Gallery b={block} />;
    case 'video':
      return <Video b={block} />;
    case 'audio':
      return <Audio b={block} />;
    case 'timeline':
      return <Timeline b={block} />;
    case 'diagram':
      return <Diagram b={block} />;
    case 'table':
      return <Table b={block} />;
    case 'stats':
      return <Stats b={block} />;
    case 'chart':
      return <Chart b={block} />;
    case 'sources':
      return <Sources b={block} />;
    case 'files':
      return <Files b={block} />;
    case 'diff':
      return <Diff b={block} />;
    case 'wasnow':
      return <WasNow b={block} />;
    case 'checklist':
      return <Checklist b={block} />;
    case 'needs':
      return <Needs b={block} bubbleId={bubbleId} comments={comments} />;
    case 'art':
      return <Art b={block} />;
    case 'tune':
      return <Tune b={block} bubbleId={bubbleId} />;
    case 'play':
      return <Play b={block} bubbleId={bubbleId} />;
    case 'piece':
      return <Piece b={block} />;
    case 'live':
      return <Live b={block} />;
    case 'projects':
      return <ProjectsList b={block} />;
    case 'persona':
      return <PersonaStates />;
    default:
      return <Fragment />;
  }
}
