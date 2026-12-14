import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import { useT } from '../store';
import { clamp, media, NOMEDIA } from '../lib';
import { Icon } from '../ui/Icon';
import { PlayGlyph, RateMenu, SkipButton, VolumeControl, claimPlayback, fmtClock as fmt, releasePlayback, useRate, useVolume } from './mediaControls';
import './audio.css';

/**
 * Аудиоплеер отчёта. Вторая версия (30.11): первая была «кнопка-конфета и волна», без громкости — пользователь её не принял.
 * Теперь это инструмент из двух частей, как в монтажных программах:
 *  — дорожка: плотная настоящая волна звука, линейка времени под ней, бегунок с ручкой; ведёшь мышкой — видно время
 *    и кусок, который проскочишь; нажал или потянул — перемотал;
 *  — пульт: назад на 5 секунд, пуск, вперёд на 5; время; скорость (списком); громкость с ползунком и «без звука»;
 *    текст записи; скачать файл.
 * Громкость и скорость запоминаются. Играет всегда один плеер. Клавиши: пробел — пуск, ←/→ — 5 секунд, ↑/↓ — громкость, M — звук.
 * Ход дорожки пишется в стиль напрямую по кадрам, без перерисовки отчёта.
 */

const PEAKS = 600; // с запасом: под любую ширину столбики собираются из этих отсчётов
const H = 64; // высота дорожки
const BIG = 24 * 1024 * 1024; // больше — волну не строим
const peaksOf = new Map<string, Promise<number[] | null>>();

/** Громкость по времени: PEAKS чисел от 0 до 1. Не вышло прочитать звук — null, тогда дорожка ровная, а не выдуманная. */
function loadPeaks(url: string): Promise<number[] | null> {
  let p = peaksOf.get(url);
  if (!p) {
    p = (async () => {
      try {
        const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Ctx) return null;
        // Волна строится из всего файла в памяти: часовая запись заняла бы больше гигабайта. Большой файл — ровная дорожка.
        const res = await fetch(url);
        if (Number(res.headers.get('content-length') ?? 0) > BIG || !res.ok) {
          void res.body?.cancel();
          return null;
        }
        const buf = await res.arrayBuffer();
        if (buf.byteLength > BIG) return null;
        const ctx = new Ctx();
        try {
          const audio = await ctx.decodeAudioData(buf);
          const ch = audio.getChannelData(0);
          const step = Math.max(1, Math.floor(ch.length / PEAKS));
          const skip = Math.max(1, Math.floor(step / 400));
          const out: number[] = [];
          for (let i = 0; i < PEAKS; i++) {
            let sum = 0;
            let n = 0;
            const to = Math.min(ch.length, (i + 1) * step);
            // среднеквадратичная громкость куска: ровнее и ближе к тому, что слышно, чем самый громкий отсчёт
            for (let j = i * step; j < to; j += skip) {
              sum += ch[j] * ch[j];
              n++;
            }
            out.push(Math.sqrt(sum / Math.max(1, n)));
          }
          const top = Math.max(...out, 0.0001);
          return out.map((v) => Math.pow(v / top, 0.8));
        } finally {
          void ctx.close();
        }
      } catch {
        return null;
      }
    })();
    peaksOf.set(url, p);
  }
  return p;
}

/** Отметки линейки: шаг такой, чтобы подписей было не больше восьми. */
function ticksOf(dur: number): number[] {
  if (!dur) return [];
  const step = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800].find((s) => dur / s <= 8) ?? 3600;
  const out: number[] = [];
  for (let t = 0; t <= dur - step * 0.35; t += step) out.push(t);
  return out;
}

export function AudioPlayer({ src, caption, transcript }: { src: string; caption?: string; transcript?: string }) {
  const t = useT();
  const url = media(src);
  const audio = useRef<HTMLAudioElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [playing, setPlaying] = useState(false);
  const [dur, setDur] = useState(0);
  const [now, setNow] = useState(0);
  const [peaks, setPeaks] = useState<number[] | null | undefined>(undefined);
  const [width, setWidth] = useState(0);
  const [hover, setHover] = useState<number | null>(null);
  const [open, setOpen] = useState(false);
  const [rate, setRate] = useRate();
  const { volume, muted, setMuted, loud, quiet } = useVolume();

  useEffect(() => {
    let live = true;
    setPeaks(undefined);
    void loadPeaks(url).then((p) => live && setPeaks(p));
    return () => {
      live = false;
    };
  }, [url]);

  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const fit = () => setWidth(Math.round(el.clientWidth));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Дорожка — одна фигура-трафарет из столбиков: 2 точки столбик, 1,5 точки промежуток. Цвет под ней делится на «сыграно»,
  // «проскочишь» и «впереди» одной заливкой — так вся дорожка остаётся одним элементом страницы.
  const shape = useMemo(() => {
    if (!width) return '';
    const bw = 2;
    const gap = 1.5;
    const count = Math.max(8, Math.floor((width + gap) / (bw + gap)));
    const per = (peaks?.length ?? count) / count;
    let d = '';
    for (let i = 0; i < count; i++) {
      let top = 0;
      if (peaks) for (let j = Math.floor(i * per); j < Math.max(Math.floor(i * per) + 1, Math.floor((i + 1) * per)); j++) top = Math.max(top, peaks[j] ?? 0);
      const h = peaks ? Math.max(2, Math.round(top * (H - 4))) : 2;
      d += `<rect x="${(i * (bw + gap)).toFixed(1)}" y="${((H - h) / 2).toFixed(1)}" width="${bw}" height="${h}" rx="1"/>`;
    }
    return `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${H}" viewBox="0 0 ${width} ${H}">${d}</svg>`)}")`;
  }, [peaks, width]);

  // ход: по кадрам, пока играет; в стиль напрямую, чтобы отчёт не перерисовывался десятки раз в секунду
  const paint = () => {
    const a = audio.current;
    const el = stage.current;
    if (!a || !el) return;
    el.style.setProperty('--p', String(a.duration ? a.currentTime / a.duration : 0));
  };
  useEffect(() => {
    if (!playing) return paint();
    let raf = 0;
    const tick = () => {
      paint();
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  useEffect(() => {
    const a = audio.current;
    if (!a) return;
    a.playbackRate = rate;
    a.volume = volume;
    a.muted = muted;
  }, [rate, volume, muted]);
  useEffect(() => {
    const a = audio.current;
    return () => releasePlayback(a);
  }, []);
  const toggle = () => {
    const a = audio.current;
    if (!a) return;
    if (a.paused) {
      claimPlayback(a); // играет всегда что-то одно: прежний плеер замолкает
      void a.play();
    } else a.pause();
  };
  const seek = (sec: number) => {
    const a = audio.current;
    if (!a || !a.duration) return;
    a.currentTime = clamp(sec, 0, Math.max(0, a.duration - 0.05));
    setNow(a.currentTime);
    paint();
  };
  const at = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return clamp((e.clientX - r.left) / r.width, 0, 1);
  };
  const drag = useRef(false);
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const el = e.target as HTMLElement;
    if (el.tagName === 'INPUT') return;
    if (e.key === ' ' || e.key === 'k' || e.key === 'л') {
      if (el.closest('button, a') && e.key === ' ') return;
      e.preventDefault();
      toggle();
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      e.stopPropagation();
      seek((audio.current?.currentTime ?? 0) + (e.key === 'ArrowRight' ? 5 : -5));
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      e.stopPropagation();
      loud(volume + (e.key === 'ArrowUp' ? 0.1 : -0.1));
    } else if (e.key === 'm' || e.key === 'ь') setMuted((m) => !m);
  };

  const p = dur ? now / dur : 0;

  return (
    <div className={`audiop${playing ? ' is-playing' : ''}${peaks === undefined ? ' is-loading' : ''}`} onKeyDown={onKey}>
      <audio
        ref={audio}
        src={NOMEDIA ? undefined : url}
        data-src={url}
        preload="metadata"
        onLoadedMetadata={(e) => setDur(Number.isFinite(e.currentTarget.duration) ? e.currentTarget.duration : 0)}
        onDurationChange={(e) => setDur(Number.isFinite(e.currentTarget.duration) ? e.currentTarget.duration : 0)}
        onTimeUpdate={(e) => setNow(e.currentTarget.currentTime)}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={(e) => {
          setPlaying(false);
          e.currentTarget.currentTime = 0;
          setNow(0);
        }}
      />

      {/* дорожка */}
      <div
        ref={stage}
        className={`audiop-stage${hover != null ? ' is-hover' : ''}`}
        role="slider"
        tabIndex={0}
        aria-label={t('Перемотка', 'Seek')}
        aria-valuemin={0}
        aria-valuemax={Math.round(dur)}
        aria-valuenow={Math.round(now)}
        aria-valuetext={`${fmt(now)} / ${fmt(dur)}`}
        style={{ '--p': p, '--hv': hover ?? 0 } as CSSProperties}
        onPointerDown={(e) => {
          if (!dur || e.button !== 0) return;
          drag.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
          seek(at(e) * dur);
        }}
        onPointerMove={(e) => {
          const x = at(e);
          setHover(x);
          if (drag.current && dur) seek(x * dur);
        }}
        onPointerUp={() => (drag.current = false)}
        onPointerCancel={() => (drag.current = false)}
        onPointerLeave={() => !drag.current && setHover(null)}
      >
        <div className="audiop-shape" style={{ maskImage: shape, WebkitMaskImage: shape } as CSSProperties} />
        <span className="audiop-seek" aria-hidden />
        <span className="audiop-head" aria-hidden />
        {hover != null && dur > 0 && (
          <span className="audiop-tip" aria-hidden>
            {fmt(hover * dur)}
          </span>
        )}
      </div>
      <div className="audiop-ruler" aria-hidden>
        {ticksOf(dur).map((s) => (
          <i key={s} style={{ left: `${(s / dur) * 100}%` }}>
            {fmt(s)}
          </i>
        ))}
      </div>

      {/* пульт */}
      <div className="audiop-bar">
        <div className="audiop-transport">
          <SkipButton onSkip={() => seek(now - 5)} />
          <button className="audiop-play" onClick={toggle} aria-label={playing ? t('Пауза', 'Pause') : t('Слушать', 'Play')} title={playing ? t('Пауза  Пробел', 'Pause  Space') : t('Слушать  Пробел', 'Play  Space')}>
            <PlayGlyph playing={playing} />
          </button>
          <SkipButton forward onSkip={() => seek(now + 5)} />
        </div>
        <span className="audiop-time">
          <b>{fmt(now)}</b>
          <i>{dur ? fmt(dur) : '—'}</i>
        </span>
        <span className="audiop-gap" />
        <div className="audiop-tools">
          <RateMenu rate={rate} onPick={setRate} />
          <VolumeControl volume={volume} muted={muted} quiet={quiet} onMute={() => setMuted((m) => !m)} onLoud={loud} />
          {transcript && (
            <button className={`audiop-ic${open ? ' on' : ''}`} onClick={() => setOpen((o) => !o)} title={open ? t('Скрыть текст', 'Hide text') : t('Показать текст', 'Show text')} aria-label={open ? t('Скрыть текст', 'Hide text') : t('Показать текст', 'Show text')} aria-expanded={open}>
              <Icon name="quote" size={18} stroke={1.7} />
            </button>
          )}
          <a className="audiop-ic" href={url} download title={t('Скачать файл', 'Download the file')} aria-label={t('Скачать файл', 'Download the file')}>
            <Icon name="download" size={18} stroke={1.7} />
          </a>
        </div>
      </div>

      {open && transcript && <p className="audiop-transcript selectable">{transcript}</p>}
      {caption && <p className="audiop-caption">{caption}</p>}
    </div>
  );
}
