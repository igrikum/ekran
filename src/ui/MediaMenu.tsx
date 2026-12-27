import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'motion/react';
import { get, set, useStore, useT } from '../store';
import { openPic } from '../views/Pics';
import { Icon } from './Icon';
import { CompareBoard } from '../report/CompareBoard';
import { AudioPlayer } from '../report/AudioPlayer';
import { canMark, clockOf, markFrame } from '../report/mediaControls';
import { callPen, canPen } from '../report/Marker';
import './overlays.css';

/**
 * Меню по правой кнопке на картинке, видео и звуке Экрана (media-menu, пожелание из подключённого проекта 05.12.2026;
 * звук — audio-menu, 14.12.2026: весь плеер, с волной, кнопками и ползунком, кроме текста записи — там обычное «Копировать»).
 * Одно на все места — отчёт, доска сравнения, окно «Медиа», виджеты: слушает правую кнопку на всей странице
 * и узнаёт файл по адресу /media/…. Чужие картинки (из сети) и всё остальное получают обычное меню браузера.
 * Alt + правая кнопка — тоже обычное меню: вдруг нужно именно оно.
 */

type Hit = { name: string; kind: 'video' | 'image' | 'audio'; x: number; y: number; video: HTMLVideoElement | null; bubble: string | null; /** сам элемент: ему говорят «обвести» */ el: HTMLElement };

/** Имя файла в медиа по адресу элемента; null — не наш файл. */
export function mediaNameOf(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url, location.href);
    if (u.origin !== location.origin || !u.pathname.startsWith('/media/')) return null;
    const name = decodeURIComponent(u.pathname.slice('/media/'.length));
    return name && !name.split('/').includes('..') ? name : null;
  } catch {
    return null;
  }
}

const VIDEO = /\.(mp4|webm|mov|m4v)$/i;
const AUDIO = /\.(mp3|wav|m4a|aac|ogg|oga|opus|flac|aiff?|weba)$/i;
const baseName = (name: string) => name.split('/').pop() ?? name;

/** Что под курсором: сам элемент, а если щёлкнули по кнопкам поверх видео — видео под ними. */
function hitAt(target: EventTarget | null, x: number, y: number): Hit | null {
  const el = target instanceof Element ? target : null;
  if (!el) return null;
  // текст записи под звуком — обычный текст: там нужно своё «Копировать» браузера
  if (el.closest('.audiop-transcript, .audiop-caption')) return null;
  let media = el.closest<HTMLElement>('img, video, audio');
  if (!media) {
    const host = el.closest<HTMLElement>('.videop, .audiop, .cmp-tile, .pic-frame, .shelf-pic, .vw-thumb, .vw-stage');
    media = host?.querySelector<HTMLElement>('video, audio, img') ?? null;
  }
  if (!media) return null;
  // у превью видео (картинка-обложка) настоящий файл лежит в data-src
  const real = media.dataset.src ?? (media instanceof HTMLMediaElement ? media.currentSrc || media.getAttribute('src') : media instanceof HTMLImageElement ? media.currentSrc || media.src : null);
  const raw = media.dataset.src;
  const name = mediaNameOf(real) ?? (raw && !/^(https?:|data:|blob:|\/)/.test(raw) ? mediaNameOf(`/media/${raw}`) : null);
  if (!name) return null;
  const video = media instanceof HTMLVideoElement && media.readyState >= 2 && mediaNameOf(media.currentSrc || media.getAttribute('src')) === name ? media : null;
  // «Перейти к месту в отчёте» — только снаружи отчёта: в окне «Медиа» и в виджете
  const inReport = !!el.closest('.sheet-wrap');
  const bubble = inReport ? null : (el.closest<HTMLElement>('[data-bubble]')?.dataset.bubble ?? el.closest<HTMLElement>('.shelf[data-id]')?.dataset.id ?? null);
  return { name, kind: media instanceof HTMLAudioElement || AUDIO.test(name) ? 'audio' : VIDEO.test(name) ? 'video' : 'image', x, y, video, bubble, el: media };
}

const post = async (url: string, body: unknown) => {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => null);
  if (!j?.ok) throw new Error(j?.error ?? `${r.status}`);
  return j.result;
};
const say = (text: string) => set((s) => ({ toast: { text, undo: false, n: (s.toast?.n ?? 0) + 1 } }));
const download = (href: string, file: string) => {
  const a = document.createElement('a');
  a.href = href;
  a.download = file;
  document.body.appendChild(a);
  a.click();
  a.remove();
};
/** Finder и программы — на этом Маке. С телефона или чужого компьютера эти пункты ничего бы не показали человеку. */
const onThisMac = () => /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname) && !matchMedia('(pointer: coarse)').matches && /Mac/i.test(navigator.platform || navigator.userAgent);
const stamp = (sec: number) => `${String(Math.floor(sec / 60)).padStart(2, '0')}-${String(Math.floor(sec % 60)).padStart(2, '0')}`;

export function MediaMenu() {
  const t = useT();
  const [hit, setHit] = useState<Hit | null>(null);
  const [pick, setPick] = useState<string | null>(null); // первый файл для «Сравнить с…»
  const [pair, setPair] = useState<[string, string] | null>(null);
  // в куске отчёта «меню звука» пункты настоящие: кусок показывает меню целиком, как в отчёте
  const shot = useStore((s) => s.shot) && !MENU_PIECE;

  useEffect(() => {
    const onMenu = (e: MouseEvent) => {
      if (e.altKey) return;
      const h = hitAt(e.target, e.clientX, e.clientY);
      if (!h) return;
      e.preventDefault();
      // меню виджета и графа по правой кнопке не открываются поверх нашего
      e.stopPropagation();
      setHit(h);
    };
    // Esc ловим здесь, один раз и раньше всех: подсказка внизу и отчёт тоже слушают Esc и перехватывали его у меню
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !open.current) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      open.current();
    };
    window.addEventListener('contextmenu', onMenu, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('contextmenu', onMenu, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }, []);
  // что закрывает Esc сейчас: меню, иначе доска сравнения
  const open = useRef<(() => void) | null>(null);
  open.current = hit ? () => setHit(null) : pair ? () => setPair(null) : null;

  const close = () => setHit(null);
  const name = hit?.name ?? '';
  const href = `/media/${name.split('/').map(encodeURIComponent).join('/')}`;
  const local = onThisMac();

  const where = async () => (await post('/api/media/where', { name })).abs as string;
  const run = (fn: () => Promise<void> | void) => async () => {
    close();
    try {
      await fn();
    } catch (e) {
      say(t(`Не вышло: ${(e as Error).message}`, `Didn't work: ${(e as Error).message}`));
    }
  };

  const reveal = run(async () => {
    await post('/api/file/open', { path: await where(), how: 'reveal' });
  });
  const openApp = run(async () => {
    const r = await post('/api/file/open', { path: await where(), how: 'open' });
    if (r?.revealed) say(t('Этот файл программой не открывается — показал в Finder', 'This file does not open in an app — shown in Finder'));
  });
  // В буфер пишем в ту же секунду, что нажали: после ожидания браузер может уже не пустить (окно «не в фокусе»).
  // Поэтому путь узнаём заранее, когда меню открылось.
  const [abs, setAbs] = useState<{ name: string; abs: string } | null>(null);
  useEffect(() => {
    if (!hit || shot) return;
    let live = true;
    post('/api/media/where', { name: hit.name })
      .then((r) => live && setAbs({ name: hit.name, abs: r.abs }))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [hit, shot]);
  const copyPath = run(async () => {
    await navigator.clipboard.writeText(abs?.name === name ? abs.abs : await where());
    say(t('Путь к файлу скопирован', 'File path copied'));
  });
  const save = run(() => download(href, baseName(name)));
  // буфер берёт только PNG: любую картинку перерисовываем в PNG; запись начинается сразу, картинка дорисуется следом
  const copyImage = run(async () => {
    const png = (async () => {
      const img = new Image();
      img.src = href;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      c.getContext('2d')!.drawImage(img, 0, 0);
      const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/png'));
      if (!blob) throw new Error(t('картинка не прочиталась', 'the picture could not be read'));
      return blob;
    })();
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
    say(t('Картинка скопирована', 'Picture copied'));
  });
  const v = hit?.video ?? null;
  const frame = run(async () => {
    if (!v || !v.videoWidth) throw new Error(t('ролик ещё не загрузился', 'the clip has not loaded yet'));
    const c = document.createElement('canvas');
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    c.getContext('2d')!.drawImage(v, 0, 0);
    const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/png'));
    if (!blob) throw new Error(t('кадр не прочитался', 'the frame could not be read'));
    const url = URL.createObjectURL(blob);
    download(url, `${baseName(name).replace(/\.[^.]+$/, '')}-${t('кадр', 'frame')}-${stamp(v.currentTime)}.png`);
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    say(t(`Кадр ${stamp(v.currentTime).replace('-', ':')} сохранён в «Загрузки»`, `Frame ${stamp(v.currentTime).replace('-', ':')} saved to Downloads`));
  });
  const compare = run(() => {
    if (pick && pick !== name) {
      setPair([pick, name]);
      setPick(null);
    } else {
      setPick(name);
      say(t('Запомнил. Теперь правой кнопкой по второму — «Сравнить»', 'Remembered. Now right-click the second one — "Compare"'));
    }
  });
  // тот же путь, что у галереи: закрыть её, перевернуть экран, если пузырь на Изнанке, открыть отчёт и подвести к файлу
  const goTo = run(() => {
    const b = get().data.graph?.bubbles.find((x) => x.id === hit!.bubble);
    if (!b) throw new Error(t('пузыря уже нет', 'the bubble is gone'));
    openPic({ bubble: b, block: '', src: name });
  });

  return (
    <>
      {hit && (
        <Menu x={hit.x} y={hit.y} onClose={close} title={baseName(name)}>
          {v && canMark(v) && (
            <button
              onClick={() => {
                close();
                markFrame(v, baseName(name));
              }}
            >
              <Icon name="comment" size={16} />
              {t(`Пометка к ${clockOf(v)}`, `Note at ${clockOf(v)}`)}
            </button>
          )}
          {hit.kind !== 'audio' && canPen(hit.el) && (
            <button
              onClick={() => {
                close();
                callPen(hit.el);
              }}
            >
              <Icon name="pen" size={16} />
              {hit.kind === 'video' ? t('Обвести на кадре', 'Circle on the frame') : t('Обвести на картинке', 'Circle on the picture')}
            </button>
          )}
          {((v && canMark(v)) || (hit.kind !== 'audio' && canPen(hit.el))) && <hr />}
          {local && !shot && (
            <button onClick={reveal}>
              <Icon name="file" size={16} />
              {t('Показать в Finder', 'Show in Finder')}
            </button>
          )}
          {local && !shot && (
            <button onClick={openApp}>
              <Icon name="external" size={16} />
              {hit.kind === 'image' ? t('Открыть в программе', 'Open in app') : t('Открыть в плеере', 'Open in player')}
            </button>
          )}
          <button onClick={save}>
            <Icon name="download" size={16} />
            {t('Скачать', 'Download')}
          </button>
          {!shot && (
            <button onClick={copyPath}>
              <Icon name="copy" size={16} />
              {t('Копировать путь', 'Copy path')}
            </button>
          )}
          {hit.kind === 'image' && typeof ClipboardItem !== 'undefined' && (
            <button onClick={copyImage}>
              <Icon name="image" size={16} />
              {t('Копировать картинку', 'Copy picture')}
            </button>
          )}
          {hit.kind === 'video' && v && (
            <button onClick={frame}>
              <Icon name="image" size={16} />
              {t(`Сохранить этот кадр (${stamp(v.currentTime).replace('-', ':')})`, `Save this frame (${stamp(v.currentTime).replace('-', ':')})`)}
            </button>
          )}
          {/* доска сравнения показывает кадры: звук на ней не сравнить */}
          {(hit.kind !== 'audio' || hit.bubble) && <hr />}
          {hit.kind !== 'audio' && (
            <>
              <button onClick={compare}>
                <Icon name="split" size={16} />
                {pick && pick !== name ? t(`Сравнить с «${baseName(pick)}»`, `Compare with “${baseName(pick)}”`) : pick === name ? t('Выбрано для сравнения', 'Picked for comparing') : t('Сравнить с…', 'Compare with…')}
              </button>
              {pick && (
                <button
                  onClick={() => {
                    setPick(null);
                    close();
                  }}
                >
                  <Icon name="close" size={16} />
                  {t('Не сравнивать', "Don't compare")}
                </button>
              )}
            </>
          )}
          {hit.bubble && (
            <button onClick={goTo}>
              <Icon name="target" size={16} />
              {t('Перейти к месту в отчёте', 'Go to its place in the report')}
            </button>
          )}
        </Menu>
      )}
      {pair && <ComparePair items={pair} onClose={() => setPair(null)} />}
    </>
  );
}

/** Меню у курсора: не вылезает за край окна, закрывается щелчком мимо, Esc, прокруткой и сменой окна. */
function Menu({ x, y, title, onClose, children }: { x: number; y: number; title: string; onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });
  useLayoutEffect(() => {
    const w = ref.current!.offsetWidth;
    const h = ref.current!.offsetHeight;
    setPos({ x: Math.max(8, Math.min(x, innerWidth - w - 8)), y: Math.max(8, y + h > innerHeight - 8 ? y - h : y) });
  }, [x, y]);
  useEffect(() => {
    const down = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && onClose();
    const away = () => onClose();
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('wheel', away, { passive: true, capture: true });
    window.addEventListener('blur', away);
    window.addEventListener('resize', away);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('wheel', away, true);
      window.removeEventListener('blur', away);
      window.removeEventListener('resize', away);
    };
  }, [onClose]);
  return createPortal(
    <motion.div
      ref={ref}
      className="qmenu glass mmenu"
      role="menu"
      style={{ left: pos.x, top: pos.y }}
      initial={{ opacity: 0, scale: 0.96 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.12 }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="qmenu-title">{title}</div>
      {children}
    </motion.div>,
    document.body,
  );
}

/** Два файла рядом — та же доска сравнения, что в отчёте (правило 18), поверх экрана. */
function ComparePair({ items, onClose }: { items: [string, string]; onClose: () => void }) {
  const t = useT();
  return createPortal(
    <div className="mcmp" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="mcmp-card glass">
        <button className="mcmp-x" onClick={onClose} aria-label={t('Закрыть', 'Close')} title={t('Закрыть (Esc)', 'Close (Esc)')}>
          <Icon name="close" size={16} />
        </button>
        <CompareBoard items={items.map((src) => ({ src, label: baseName(src) }))} />
      </div>
    </div>,
    document.body,
  );
}

/** Кусок отчёта «меню звука» (piece, part: "audio-menu"): настоящий плеер и это же меню, открытое на волне. */
export const MENU_PIECE = typeof location !== 'undefined' && new URLSearchParams(location.search).get('part') === 'audio-menu';

export function AudioMenuPiece() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // меню открывается тем же путём, что от правой кнопки; закрыл — правой кнопкой по плееру снова
    const id = setTimeout(() => {
      const st = ref.current?.querySelector('.audiop-stage');
      if (!st) return;
      const r = st.getBoundingClientRect();
      st.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: r.left + r.width * 0.4, clientY: r.top + r.height * 0.55 }));
    }, 400);
    return () => clearTimeout(id);
  }, []);
  return (
    <div ref={ref} className="menu-piece">
      <AudioPlayer src="player-sample-2.m4a" />
    </div>
  );
}
