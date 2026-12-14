import { useEffect, useMemo, useRef, useState } from 'react';
import { holdPlayMedia, PLAY_MEDIA_BRIDGE, PLAY_MEDIA_MAX, readPlayMedia } from './playMedia';

/* Живая страничка в песочнице: общий механизм для блока `play` в отчёте и для сценок окна «Что нового».
   Страничка со своим кодом работает в iframe без доступа к экрану, сети и данным (sandbox="allow-scripts"): ей передаются
   только цвета экрана, тема и язык, а она шлёт наверх два сообщения — свою высоту и итог для Claude (`ekran.take("…")`). */

const PLAY_VARS = ['--ink', '--ink-2', '--ink-3', '--ink-4', '--card', '--hairline', '--fill', '--fill-2', '--accent', '--accent-ink', '--ok', '--warn', '--bad', '--bg-0', '--bg-1', '--glass', '--glass-strong', '--glass-edge', '--glass-shadow', '--sheet'];

/** Тема экрана: меняется — страничка собирается заново в новых цветах. */
function useRootAttr(name: 'theme' | 'motion') {
  const [k, setK] = useState(() => document.documentElement.dataset[name] ?? '');
  useEffect(() => {
    const el = document.documentElement;
    const mo = new MutationObserver(() => setK(el.dataset[name] ?? ''));
    mo.observe(el, { attributes: true, attributeFilter: [`data-${name}`] });
    return () => mo.disconnect();
  }, [name]);
  return k;
}

/** Текст по адресу: null — не загрузился. Одинаковые адреса грузятся один раз. */
const cache = new Map<string, Promise<string | null>>();
export function loadText(url: string) {
  let p = cache.get(url);
  if (!p) {
    p = fetch(url)
      .then((r) => (r.ok ? r.text() : null))
      .catch(() => null);
    cache.set(url, p);
    // неудачу не запоминаем: файл могли положить позже
    void p.then((t) => t === null && cache.delete(url));
  }
  return p;
}

/* Набор деталей для сценок (public/kit/ek.html, пузырь art-mech 13.12.2026): окно Claude, пузырь, граф Экрана, телефон, папка,
   рука-указка — в стекле и цветах Экрана. Встаёт в каждую сценку сам: рисунок собирается из готовых деталей, а не с пустого листа.
   Имена в нём с приставкой ek-, поэтому старые сценки со своими стилями он не задевает. */
const KIT = `${import.meta.env.BASE_URL}kit/ek.html`;

const BRIDGE = `<script>(()=>{const send=(m)=>parent.postMessage(Object.assign({ekranPlay:1},m),'*');window.ekran={take:(text)=>{if(navigator.userActivation&&!navigator.userActivation.isActive)return;send({type:'take',text:String(text)})}};const fit=()=>{const b=document.body;const cs=getComputedStyle(b);send({type:'height',h:Math.ceil(b.getBoundingClientRect().height+parseFloat(cs.marginTop)+parseFloat(cs.marginBottom))})};const watch=()=>{new ResizeObserver(fit).observe(document.body);fit()};document.body?watch():addEventListener('DOMContentLoaded',watch);addEventListener('load',fit);})();<\/script>`;

export function PlayFrame({
  url,
  head = '',
  title,
  height = 420,
  className = 'play-frame',
  lazy = false,
  missing,
  onTake,
}: {
  /** откуда взять страничку */
  url: string;
  /** общая часть, которая встаёт в <head> перед страничкой (набор стилей и помощников для сценок) */
  head?: string;
  title: string;
  /** высота до первого сообщения от странички */
  height?: number;
  className?: string;
  /** не открывать, пока не видно на экране: в длинном списке работают только видимые */
  lazy?: boolean;
  /** что показать, если страничка не загрузилась */
  missing: string;
  /** итог от странички (`ekran.take`) — без обработчика пропускается */
  onTake?: (text: string) => void | Promise<void>;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const theme = useRootAttr('theme');
  const motion = useRootAttr('motion');
  const [seen, setSeen] = useState(!lazy);
  const [got, setGot] = useState<{ url: string; html: string | null } | null>(null);
  const [h, setH] = useState(height);
  // набор деталей: пока грузится — undefined, не загрузился — null (сценка откроется без него)
  const [kit, setKit] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let stale = false;
    void loadText(KIT).then((t) => !stale && setKit(t));
    return () => {
      stale = true;
    };
  }, []);
  const take = useRef(onTake);
  take.current = onTake;

  useEffect(() => {
    if (seen || !box.current) return;
    const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && setSeen(true), { rootMargin: '200px 0px' });
    io.observe(box.current);
    return () => io.disconnect();
  }, [seen]);

  useEffect(() => {
    if (!seen) return;
    let stale = false;
    void loadText(url).then((html) => !stale && setGot({ url, html }));
    return () => {
      stale = true;
    };
  }, [url, seen]);

  const html = got && got.url === url ? got.html : null;
  const doc = useMemo(() => {
    if (!html || kit === undefined) return '';
    const cs = getComputedStyle(document.documentElement);
    const vars = PLAY_VARS.map((v) => `${v}:${cs.getPropertyValue(v).trim() || 'initial'}`).join(';');
    const lang = document.documentElement.lang || 'ru';
    const base = `<style>:root{${vars};color-scheme:${theme === 'dark' ? 'dark' : 'light'}}html,body{margin:0;background:transparent;color:var(--ink);font:14px/1.45 -apple-system,"SF Pro Text",system-ui,sans-serif}</style>`;
    const name = url.split('/').pop()?.replace(/[^\w.-]/g, '') ?? '';
    // Сценка — картинка с кнопками, а не программа с выходом в сеть: запросы из неё закрыты, чужие скрипты и вложенные страницы тоже.
    // Картинки, видео и шрифты грузить можно. Раньше песочница сеть не закрывала, хотя должна была (обзор 30.11).
    const csp = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src * data: blob:; media-src * data: blob:; font-src * data:; style-src 'unsafe-inline' ${location.origin}; script-src 'unsafe-inline' 'unsafe-eval' ${location.origin}; connect-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'">`;
    // картинки и видео из media сценка получает через Экран (playMedia.ts): сама она до сервера не достаёт
    return `<!doctype html><html lang="${lang}" data-theme="${theme}" data-motion="${motion || 'full'}" data-src="${name}"><head><meta charset="utf-8">${csp}${base}${BRIDGE}${PLAY_MEDIA_BRIDGE}${kit ?? ''}${head}</head><body>${holdPlayMedia(html)}</body></html>`;
  }, [html, kit, theme, motion, head, url]);

  useEffect(() => {
    const asked = new Set<string>();
    const on = (e: MessageEvent) => {
      if (!frame.current || e.source !== frame.current.contentWindow) return;
      const m = e.data as { ekranPlay?: number; type?: string; h?: number; text?: string; id?: number; path?: string };
      if (!m || m.ekranPlay !== 1) return;
      // сценка просит файл из media: Экран читает его сам (только GET /media/…, только картинка, видео, звук) и отдаёт содержимое
      if (m.type === 'media' && typeof m.id === 'number' && typeof m.path === 'string') {
        const to = e.source as Window;
        const id = m.id;
        const back = (r: Blob | string) => to.postMessage(typeof r === 'string' ? { ekranPlay: 1, type: 'media', id, error: r } : { ekranPlay: 1, type: 'media', id, blob: r }, '*');
        asked.add(m.path);
        if (asked.size > PLAY_MEDIA_MAX) return back('сценка просит слишком много файлов');
        void readPlayMedia(m.path).then(back);
        return;
      }
      if (m.type === 'height' && typeof m.h === 'number') setH(Math.max(120, Math.min(1400, m.h)));
      if (m.type === 'take' && typeof m.text === 'string' && m.text.trim() && take.current) void take.current(m.text.trim().slice(0, 4000));
    };
    window.addEventListener('message', on);
    return () => window.removeEventListener('message', on);
  }, []);

  if (html === null && got) return <div className="play-missing">{missing}</div>;
  if (!doc) return <div ref={box} className={className} data-src={url.split('/').pop()} style={{ height: h }} aria-hidden />;
  return <iframe ref={frame} className={className} title={title} sandbox="allow-scripts" srcDoc={doc} data-src={url.split('/').pop()} style={{ height: h }} />;
}
