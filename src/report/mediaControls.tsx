import { createContext, useContext, useEffect, useRef, useState, type CSSProperties } from 'react';
import { useT } from '../store';
import { clamp } from '../lib';
import { Icon } from '../ui/Icon';
import { frameAt, frameTime, timecode } from '../../screen/tools/frame-names.mjs';

/**
 * Общие части пульта для аудио и видео: одна скорость и одна громкость на оба плеера (запоминаются),
 * одни и те же кнопки на одних и тех же местах. Играет всегда что-то одно: включил видео — аудио замолчало.
 */

export const RATES = [0.75, 1, 1.25, 1.5, 2];
const RATE_KEY = 'ekran:audio-rate';
const VOL_KEY = 'ekran:audio-volume';

export const fmtClock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/**
 * «Пометка» к кадру (time-notes, 23.12.2026): ролик и его секунда встают над полем «Написать Claude», дальше человек
 * говорит или пишет, как обычно. Отдельного окна нет. Событие идёт от самого видео вверх: часть отчёта узнаётся по месту,
 * а раскрытые «на всё окно» плеер и доска по нему же сворачиваются — иначе они закрыли бы поле ввода.
 */
export const MARK_EVENT = 'ekran:mark';
/** Пометка есть только там, где есть куда писать: внутри открытого отчёта. */
export const canMark = (el: Element | null | undefined) => !!el?.closest('.sheet');
export function markFrame(v: HTMLVideoElement, name: string) {
  v.pause();
  const rate = rates.get(fileOf(v.currentSrc || v.src));
  const frame = rate ? `, ${document.documentElement.lang === 'en' ? 'frame' : 'кадр'} ${frameAt(v.currentTime, rate.fps)}` : '';
  v.dispatchEvent(new CustomEvent(MARK_EVENT, { bubbles: true, detail: { quote: `${name}, ${clockOf(v)}${frame}` } }));
}

/* ── кадры (frame-names, 24.12.2026): у каждого кадра есть имя — его номер; его можно просто назвать Claude ── */
export type FrameRate = { fps: number; frames: number };
const rates = new Map<string, FrameRate | null>();
const asked = new Map<string, Promise<FrameRate | null>>();
/** Время ролика с кадрами, как в Premiere: 00:05:12. Частоту узнать не вышло — просто минуты и секунды. */
export const clockAt = (sec: number, rate: FrameRate | null | undefined) => (rate ? timecode((rate.frames ? Math.min(rate.frames, frameAt(sec, rate.fps)) : frameAt(sec, rate.fps)) - 1, rate.fps) : fmtClock(sec));
/** То же про ролик на странице, на том месте, где он стоит. */
export const clockOf = (v: HTMLVideoElement) => clockAt(v.currentTime, rates.get(fileOf(v.currentSrc || v.src)));
/** Имя файла в медиа из адреса ролика; не наш файл — пустая строка. */
export const fileOf = (src: string) => {
  try {
    const u = new URL(src, location.href);
    return u.origin === location.origin && u.pathname.startsWith('/media/') ? decodeURIComponent(u.pathname.slice('/media/'.length)) : '';
  } catch {
    return '';
  }
};
/** Ролики открытого отчёта по порядку: когда их несколько, номер ролика встаёт в имя кадра («2-148»). */
export const ReportVideos = createContext<string[]>([]);

/**
 * Кадры одного ролика. Частоту говорит сервер: браузер её не знает. Не узналась — `name` пустое, а шаг берётся в 1/30 секунды.
 * step — на сколько кадров сдвинуться: ролик встаёт, и дальше стоит ровно на середине кадра, поэтому номер всегда тот, что виден.
 */
export function useFrames(src: string, ref: { current: HTMLVideoElement | null }) {
  const file = fileOf(src);
  const [rate, setRate] = useState<FrameRate | null>(() => rates.get(file) ?? null);
  useEffect(() => {
    if (!file) return setRate(null);
    let off = false;
    // файл могли заменить под тем же именем: спрашиваем по полному адресу, с версией
    let p = asked.get(src);
    if (!p)
      asked.set(
        src,
        (p = fetch('/api/media/frames', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: file }) })
          .then((r) => r.json())
          .then((j) => (j?.result?.fps > 0 ? (j.result as FrameRate) : null))
          .catch(() => (asked.delete(src), null))),
      );
    void p.then((r) => {
      rates.set(file, r);
      if (!off) setRate(r);
    });
    return () => void (off = true);
  }, [src, file]);
  const all = useContext(ReportVideos);
  const clip = all.length > 1 ? all.indexOf(file) + 1 : 0;
  const fps = rate?.fps ?? 30;
  const snap = (n: number) => {
    const v = ref.current;
    if (!v || !v.duration) return 0;
    const last = rate?.frames || Math.max(1, Math.round(v.duration * fps));
    v.currentTime = Math.min(frameTime(clamp(n, 1, last), fps), v.duration);
    return v.currentTime;
  };
  return {
    rate,
    /** Время с кадрами на этой секунде. */
    clock: (sec: number) => clockAt(sec, rate),
    /** Длина ролика тем же счётом: сколько в нём всего кадров. */
    length: (dur: number) => (rate ? timecode(rate.frames || Math.round(dur * fps), fps) : fmtClock(dur)),
    /** Имя кадра на этой секунде: «148» или «2-148». short — без номера ролика (доска сравнения: кадр один на всех). */
    name: (sec: number, short = false) => (rate ? `${clip > 0 && !short ? `${clip}-` : ''}${rate.frames ? Math.min(rate.frames, frameAt(sec, fps)) : frameAt(sec, fps)}` : ''),
    step: (d: number) => {
      const v = ref.current;
      if (!v) return 0;
      if (!v.paused) v.pause();
      return snap(frameAt(v.currentTime, fps) + d);
    },
    /** Встать ровно на тот кадр, что сейчас виден. */
    settle: () => (rate && ref.current ? snap(frameAt(ref.current.currentTime, fps)) : 0),
  };
}

/**
 * Листать кадры вбок, пока зажат ⌥ или ⌘: двумя пальцами по трекпаду, колесом или мышью. Слова пользователя: «option или command надо
 * зажимать… чтобы я в бок видео перелистывал в нашем плеере, и только по кадрам перемещался».
 * board — доска сравнения: там ⌘ с колесом приближает, а мышь таскает кадр, поэтому кадры листает только ⌥ с трекпадом.
 */
export function useFrameSwipe(box: { current: HTMLElement | null }, step: (d: number) => void, board = false) {
  const go = useRef(step);
  go.current = step;
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let rest = 0;
    let from: number | null = null;
    let moved = false;
    const by = (px: number, size: number) => {
      rest += px;
      const n = Math.trunc(rest / size);
      if (!n) return;
      rest -= n * size;
      go.current(n);
    };
    const held = (e: { altKey: boolean; metaKey: boolean }) => e.altKey || (e.metaKey && !board);
    const onWheel = (e: WheelEvent) => {
      if (!held(e) || e.ctrlKey) return;
      e.preventDefault();
      e.stopPropagation();
      by(Math.abs(e.deltaX) >= Math.abs(e.deltaY) ? e.deltaX : e.deltaY, 18);
    };
    const onDown = (e: globalThis.PointerEvent) => {
      if (board || !held(e) || e.button !== 0 || !(e.target instanceof HTMLVideoElement || (e.target instanceof Element && e.target.closest('.mk-layer')))) return;
      from = e.clientX;
      rest = 0;
      moved = false;
    };
    const onMove = (e: globalThis.PointerEvent) => {
      if (from == null) return;
      if (Math.abs(e.clientX - from) > 3) moved = true;
      by(e.clientX - from, 9);
      from = e.clientX;
    };
    const onUp = () => void (from = null);
    // после перелистывания мышью щелчок не должен пускать ролик
    const onClick = (e: MouseEvent) => {
      if (!moved) return;
      moved = false;
      e.stopPropagation();
      e.preventDefault();
    };
    el.addEventListener('wheel', onWheel, { passive: false, capture: true });
    el.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    el.addEventListener('click', onClick, true);
    return () => {
      el.removeEventListener('wheel', onWheel, true);
      el.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      el.removeEventListener('click', onClick, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
export const rateText = (r: number) => `${String(r).replace('.', ',')}×`;

const num = (key: string, fallback: number, ok: (v: number) => boolean) => {
  const raw = localStorage.getItem(key);
  const v = raw == null ? NaN : Number(raw);
  return ok(v) ? v : fallback;
};

let current: HTMLMediaElement | null = null;
/** Перед пуском: тот, кто играл до этого, замолкает. */
export function claimPlayback(el: HTMLMediaElement) {
  if (current && current !== el) current.pause();
  current = el;
}
export function releasePlayback(el: HTMLMediaElement | null) {
  if (current === el) current = null;
}

export function useRate() {
  const [rate, setRate] = useState(() => num(RATE_KEY, 1, (v) => RATES.includes(v)));
  return [
    rate,
    (r: number) => {
      setRate(r);
      localStorage.setItem(RATE_KEY, String(r));
    },
  ] as const;
}

export function useVolume(startMuted = false) {
  const [volume, setVolume] = useState(() => num(VOL_KEY, 1, (v) => v >= 0 && v <= 1));
  const [muted, setMuted] = useState(startMuted);
  const loud = (v: number) => {
    const next = clamp(Math.round(v * 100) / 100, 0, 1);
    setVolume(next);
    setMuted(false);
    localStorage.setItem(VOL_KEY, String(next));
  };
  return { volume, muted, setMuted, loud, quiet: muted || volume === 0 };
}

/** Значок пуска и паузы: залитый, со скруглёнными углами. */
export function PlayGlyph({ playing, size = 20 }: { playing: boolean; size?: number }) {
  return (
    <svg viewBox="0 0 20 20" width={size} height={size} aria-hidden>
      {playing ? <path d="M6.2 4.6h2.4v10.8H6.2zM11.4 4.6h2.4v10.8h-2.4z" /> : <path d="M7.4 4.5v11a.7.7 0 0 0 1.07.59l8.3-5.5a.7.7 0 0 0 0-1.18L8.47 3.91A.7.7 0 0 0 7.4 4.5z" />}
    </svg>
  );
}

/** «На 5 секунд»: круговая стрелка с пятёркой внутри; вперёд — та же стрелка зеркально. */
export function SkipButton({ forward, onSkip, onFrame }: { forward?: boolean; onSkip: () => void; onFrame?: () => void }) {
  const t = useT();
  const label = forward ? t('Вперёд на 5 секунд', 'Forward 5 seconds') : t('Назад на 5 секунд', 'Back 5 seconds');
  const key = forward ? '→' : '←';
  return (
    <button className={`audiop-ic audiop-skip${forward ? ' is-fwd' : ''}`} onClick={(e) => (onFrame && (e.altKey || e.metaKey) ? onFrame() : onSkip())} title={`${label}  ${key}${onFrame ? t(`\nНа один кадр: с зажатым ⌥ или ⌘`, `\nOne frame: hold ⌥ or ⌘`) : ''}`} aria-label={label}>
      <Icon name="restore" size={22} stroke={1.5} />
      <b>5</b>
    </button>
  );
}

/** Скорость: кнопка и список над ней. Закрывается щелчком мимо и клавишей Esc. */
export function RateMenu({ rate, onPick }: { rate: number; onPick: (r: number) => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const off = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !(e.target as HTMLElement).closest('.audiop-pop')) setOpen(false);
    };
    document.addEventListener('pointerdown', off);
    document.addEventListener('keydown', off);
    return () => {
      document.removeEventListener('pointerdown', off);
      document.removeEventListener('keydown', off);
    };
  }, [open]);
  return (
    <span className="audiop-pop">
      <button className={`audiop-rate${rate !== 1 ? ' on' : ''}`} onClick={() => setOpen((o) => !o)} title={t('Скорость', 'Speed')} aria-label={t(`Скорость ${rate}`, `Speed ${rate}`)} aria-expanded={open}>
        {rateText(rate)}
      </button>
      {open && (
        <span className="audiop-rates" role="menu">
          {RATES.map((r) => (
            <button
              key={r}
              role="menuitemradio"
              aria-checked={r === rate}
              className={r === rate ? 'on' : ''}
              onClick={() => {
                onPick(r);
                setOpen(false);
              }}
            >
              {rateText(r)}
            </button>
          ))}
        </span>
      )}
    </span>
  );
}

/** Громкость: значок («без звука» по нажатию) и ползунок. */
export function VolumeControl({ volume, muted, quiet, onMute, onLoud }: { volume: number; muted: boolean; quiet: boolean; onMute: () => void; onLoud: (v: number) => void }) {
  const t = useT();
  return (
    <span className="audiop-vol">
      <button className="audiop-ic" onClick={onMute} title={quiet ? t('Включить звук  M', 'Unmute  M') : t('Без звука  M', 'Mute  M')} aria-label={quiet ? t('Включить звук', 'Unmute') : t('Без звука', 'Mute')}>
        <Icon name={quiet ? 'mute' : 'sound'} size={18} stroke={1.7} />
      </button>
      <input
        type="range"
        min={0}
        max={1}
        step={0.01}
        value={muted ? 0 : volume}
        onChange={(e) => onLoud(Number(e.currentTarget.value))}
        aria-label={t('Громкость', 'Volume')}
        title={t('Громкость  ↑ ↓', 'Volume  ↑ ↓')}
        style={{ '--v': `${(muted ? 0 : volume) * 100}%` } as CSSProperties}
      />
    </span>
  );
}
