import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import { useT } from '../store';
import { clamp, NOMEDIA } from '../lib';
import { Icon } from '../ui/Icon';
import { PlayGlyph, RateMenu, SkipButton, VolumeControl, claimPlayback, fmtClock as fmt, releasePlayback, useRate, useVolume } from './mediaControls';
import './audio.css';
import './video.css';

/**
 * Видеоплеер отчёта (30.11): свой пульт вместо кнопок браузера — тот же, что у аудиоплеера, на тех же местах.
 *  — полоса перемотки: сыграно, загружено, время под курсором; нажал или потянул — перемотал;
 *  — пульт: назад на 5 секунд, пуск, вперёд на 5; время; скорость; громкость; на всё окно;
 *  — пульт сам прячется через пару секунд, пока видео играет, и возвращается от движения мыши;
 *  — щелчок по видео — пуск и пауза, двойной — на всё окно и обратно;
 *  — клавиши: пробел, ←/→, ↑/↓, M, F, Esc.
 * `embed` — видео внутри просмотра картинок: оно уже во всё окно, своей кнопки «на всё окно» у него нет.
 * `tile` — маленькое видео в ленте или сетке: там только пуск и «раскрыть», полный пульт появляется на всё окно.
 * «На всё окно» — сцена уходит в верхний слой страницы; так это работает и в панели приложения Claude,
 * где настоящий полный экран недоступен.
 */
export function VideoPlayer({ src, poster, tile, embed, startMuted }: { src: string; poster?: string; tile?: boolean; embed?: boolean; startMuted?: boolean }) {
  const t = useT();
  const stage = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const scrub = useRef<HTMLDivElement>(null);
  const [full, setFull] = useState(false);
  const [hold, setHold] = useState<{ w: number; h: number } | null>(null);
  const [playing, setPlaying] = useState(false);
  const [started, setStarted] = useState(false);
  const [dur, setDur] = useState(0);
  const [now, setNow] = useState(0);
  const [loaded, setLoaded] = useState(0);
  const [hover, setHover] = useState<number | null>(null);
  const [idle, setIdle] = useState(false);
  // вертикальное видео в отчёте: не выше окна, иначе пульт уезжает за край
  const [shape, setShape] = useState<{ w: number; h: number } | null>(null);
  const [rate, setRate] = useRate();
  // видео в ленте начинает без звука: рядом таких несколько, и звук одного не должен включаться случайно
  const { volume, muted, setMuted, loud, quiet } = useVolume(!!tile || !!startMuted);
  const small = !!tile && !full;

  const close = () => setFull(false);
  const open = () => {
    setHold(stage.current ? { w: stage.current.offsetWidth, h: stage.current.offsetHeight } : null);
    setFull(true);
  };

  // всё окно: сцена уходит в верхний слой страницы
  useLayoutEffect(() => {
    const el = stage.current;
    if (!full || !el) return;
    try {
      el.showPopover?.();
    } catch {
      /* старый браузер: сцена растянется обычным способом */
    }
    el.focus({ preventScroll: true });
    return () => {
      try {
        if (el.matches(':popover-open')) el.hidePopover();
      } catch {
        /* уже закрыта */
      }
    };
  }, [full]);
  useEffect(() => {
    if (!full) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      close();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [full]);

  useEffect(() => {
    const v = video.current;
    if (!v) return;
    v.playbackRate = rate;
    v.volume = volume;
    v.muted = muted;
  }, [rate, volume, muted]);
  useEffect(() => {
    const v = video.current;
    return () => releasePlayback(v);
  }, []);

  // ход полосы: по кадрам, пока играет; в стиль напрямую, без перерисовки отчёта
  const paint = () => {
    const v = video.current;
    const el = scrub.current;
    if (!v || !el) return;
    el.style.setProperty('--p', String(v.duration ? v.currentTime / v.duration : 0));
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
  }, [playing, small]);

  // пульт прячется, пока видео играет и мышь не двигается
  const wake = useRef(0);
  const stir = () => {
    setIdle(false);
    window.clearTimeout(wake.current);
    if (video.current && !video.current.paused) wake.current = window.setTimeout(() => setIdle(true), 2400);
  };
  useEffect(() => {
    stir();
    return () => window.clearTimeout(wake.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing]);

  const toggle = () => {
    const v = video.current;
    if (!v) return;
    if (v.paused) {
      claimPlayback(v);
      void v.play();
    } else v.pause();
  };
  const seek = (sec: number) => {
    const v = video.current;
    if (!v || !v.duration) return;
    v.currentTime = clamp(sec, 0, Math.max(0, v.duration - 0.05));
    setNow(v.currentTime);
    paint();
  };
  const at = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return clamp((e.clientX - r.left) / r.width, 0, 1);
  };
  const drag = useRef(false);
  // щелчок — пуск и пауза, двойной — на всё окно. Одиночный ждёт четверть секунды: вдруг это начало двойного
  const click = useRef(0);
  const onStageClick = () => {
    window.clearTimeout(click.current);
    click.current = window.setTimeout(toggle, 220);
  };
  const onStageDouble = () => {
    window.clearTimeout(click.current);
    if (embed) return; // внутри просмотра картинок видео уже во всё окно
    if (full) close();
    else open();
  };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const el = e.target as HTMLElement;
    if (el.tagName === 'INPUT') return;
    const k = e.key.toLowerCase();
    if (k === ' ' || k === 'k' || k === 'л') {
      if (el.closest('button, a') && k === ' ') return;
      e.preventDefault();
      toggle();
    } else if (k === 'arrowright' || k === 'arrowleft') {
      e.preventDefault();
      e.stopPropagation();
      seek((video.current?.currentTime ?? 0) + (k === 'arrowright' ? 5 : -5));
    } else if (k === 'arrowup' || k === 'arrowdown') {
      e.preventDefault();
      e.stopPropagation();
      loud(volume + (k === 'arrowup' ? 0.1 : -0.1));
    } else if (k === 'm' || k === 'ь') setMuted((m) => !m);
    else if ((k === 'f' || k === 'а') && !embed) (full ? close : open)();
    else return;
    stir();
  };

  const p = dur ? now / dur : 0;
  const tall = !!shape && shape.h > shape.w * 1.05 && !small && !embed && !full;
  return (
    <div className="videop-slot" style={full && hold ? { height: hold.h, width: hold.w } : undefined}>
      <div
        ref={stage}
        className={`videop${small ? ' is-tile' : ''}${embed ? ' is-embed' : ''}${tall ? ' is-tall' : ''}${playing ? ' is-playing' : ''}${idle && playing ? ' is-idle' : ''}${started ? ' is-started' : ''}`}
        data-full={full || undefined}
        style={tall && shape ? ({ aspectRatio: `${shape.w} / ${shape.h}` } as CSSProperties) : undefined}
        popover={full ? 'manual' : undefined}
        tabIndex={0}
        onKeyDown={onKey}
        onPointerMove={stir}
        onPointerLeave={() => playing && setIdle(true)}
      >
        <video
          ref={video}
          src={NOMEDIA ? undefined : src}
          poster={poster}
          playsInline
          preload="metadata"
          onClick={onStageClick}
          onDoubleClick={onStageDouble}
          onLoadedMetadata={(e) => {
            const v = e.currentTarget;
            setDur(Number.isFinite(v.duration) ? v.duration : 0);
            if (v.videoWidth && v.videoHeight) setShape({ w: v.videoWidth, h: v.videoHeight });
          }}
          onDurationChange={(e) => setDur(Number.isFinite(e.currentTarget.duration) ? e.currentTarget.duration : 0)}
          onTimeUpdate={(e) => setNow(e.currentTarget.currentTime)}
          onProgress={(e) => {
            const v = e.currentTarget;
            if (v.buffered.length && v.duration) setLoaded(v.buffered.end(v.buffered.length - 1) / v.duration);
          }}
          onPlay={() => {
            setPlaying(true);
            setStarted(true);
          }}
          onPause={() => setPlaying(false)}
          onEnded={() => setPlaying(false)}
        />

        {/* большая кнопка посередине, пока видео стоит */}
        {!playing && (
          <button className="videop-big" onClick={toggle} aria-label={t('Смотреть', 'Play')} title={t('Смотреть  Пробел', 'Play  Space')}>
            <PlayGlyph playing={false} size={small ? 22 : 30} />
          </button>
        )}

        {!started && dur > 0 && (
          <span className="videop-len" aria-hidden>
            {fmt(dur)}
          </span>
        )}

        {small && (
          <button type="button" className="videop-open" onClick={open} title={t('На всё окно', 'Fill the window')} aria-label={t('На всё окно', 'Fill the window')}>
            <Icon name="fit" size={15} />
          </button>
        )}
        {/* пульт есть и у маленького видео в пузыре: полоса времени, пауза, звук (журнал из проекта, 06.12.2026) — скорость и шаги только на всё окно */}
        {(
          <div className="videop-ui">
            <div
              ref={scrub}
              className={`videop-scrub${hover != null ? ' is-hover' : ''}`}
              role="slider"
              tabIndex={0}
              aria-label={t('Перемотка', 'Seek')}
              aria-valuemin={0}
              aria-valuemax={Math.round(dur)}
              aria-valuenow={Math.round(now)}
              aria-valuetext={`${fmt(now)} / ${fmt(dur)}`}
              style={{ '--p': p, '--hv': hover ?? 0, '--ld': loaded } as CSSProperties}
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
              <span className="videop-track" aria-hidden />
              <span className="videop-knob" aria-hidden />
              {hover != null && dur > 0 && (
                <span className="audiop-tip" aria-hidden>
                  {fmt(hover * dur)}
                </span>
              )}
            </div>
            <div className="audiop-bar">
              <div className="audiop-transport">
                {!small && <SkipButton onSkip={() => seek(now - 5)} />}
                <button className="audiop-play" onClick={toggle} aria-label={playing ? t('Пауза', 'Pause') : t('Смотреть', 'Play')} title={playing ? t('Пауза  Пробел', 'Pause  Space') : t('Смотреть  Пробел', 'Play  Space')}>
                  <PlayGlyph playing={playing} />
                </button>
                {!small && <SkipButton forward onSkip={() => seek(now + 5)} />}
              </div>
              <span className="audiop-time">
                <b>{fmt(now)}</b>
                <i>{dur ? fmt(dur) : '—'}</i>
              </span>
              <span className="audiop-gap" />
              <div className="audiop-tools">
                {!small && <RateMenu rate={rate} onPick={setRate} />}
                <VolumeControl volume={volume} muted={muted} quiet={quiet} onMute={() => setMuted((m) => !m)} onLoud={loud} />
                {!embed && !small && (
                  <button className="audiop-ic" onClick={() => (full ? close() : open())} title={full ? t('Свернуть  Esc', 'Exit  Esc') : t('На всё окно  F', 'Fill the window  F')} aria-label={full ? t('Свернуть видео', 'Exit') : t('На всё окно', 'Fill the window')}>
                    <Icon name={full ? 'close' : 'fit'} size={18} stroke={1.7} />
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
