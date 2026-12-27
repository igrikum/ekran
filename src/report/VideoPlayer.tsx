import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import { useT } from '../store';
import { clamp, NOMEDIA } from '../lib';
import { Icon } from '../ui/Icon';
import { PlayGlyph, RateMenu, SkipButton, VolumeControl, MARK_EVENT, canMark, claimPlayback, fmtClock, markFrame, releasePlayback, useFrames, useFrameSwipe, useRate, useVolume } from './mediaControls';
import { inMarkBar, Marker, PEN_EVENT, useMarks } from './Marker';
import './audio.css';
import './video.css';

/**
 * Видеоплеер отчёта (30.11): свой пульт вместо кнопок браузера — тот же, что у аудиоплеера, на тех же местах.
 *  — полоса перемотки: сыграно, загружено, время под курсором; нажал или потянул — перемотал;
 *  — пульт: назад на 5 секунд, пуск, вперёд на 5; время; скорость; громкость; на всё окно;
 *  — пульт сам прячется через пару секунд, пока видео играет, и возвращается от движения мыши;
 *  — щелчок по видео — пуск и пауза, двойной — на всё окно и обратно;
 *  — «Пометка»: ролик встаёт, он и секунда — над полем «Написать Claude» (time-notes);
 *  — маркер (frame-marker): потянул по стоящему кадру — обвёл красным, слова пишутся тут же под кадром, ролик остаётся на месте;
 *  — кадры (frame-names): ⌥ или ⌘ и ←/→ (или жест вбок) — по одному кадру; у вставшего ролика видно имя кадра;
 *  — время — с кадрами, как в Premiere: 00:05:12 (frame-timecode); кадры бегут и на ходу;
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
  const [marks, setMarks] = useState(false);
  // красный маркер: обводки и слова этого ролика, по кадрам
  const ink = useMarks(src);
  const [pen, setPen] = useState(false);
  const [dock, setDock] = useState<HTMLElement | null>(null);
  const inked = useRef(false);
  const callPen = useRef<() => void>(() => {});
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    setMarks(canMark(el));
    const onMark = (e: Event) => {
      // на кадре уже обведено: «Пометка» ведёт в поле у кадра, а не в разговор
      if (inked.current) {
        e.stopPropagation();
        el.parentElement?.querySelector<HTMLElement>('.mk-bar textarea')?.focus();
      } else close();
    };
    const onPen = (e: Event) => {
      e.stopPropagation();
      callPen.current();
    };
    el.addEventListener(MARK_EVENT, onMark);
    el.addEventListener(PEN_EVENT, onPen);
    return () => {
      el.removeEventListener(MARK_EVENT, onMark);
      el.removeEventListener(PEN_EVENT, onPen);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const frames = useFrames(src, video);
  const frame = frames.name(now);
  const step = (d: number) => {
    const at = frames.step(d);
    setStarted(true);
    setNow(at);
    paint();
  };
  useFrameSwipe(stage, step);
  // у каждого кадра свои пометки: ключ — его номер, а у ролика без номеров — секунда
  const frameKey = frames.name(now, true) || `s${now.toFixed(2)}`;
  inked.current = !playing && !small && !!ink.kept[frameKey]?.strokes.length;
  const toFrame = () => {
    const v = video.current;
    if (!v) return;
    setStarted(true);
    setNow(v.currentTime);
  };
  callPen.current = () => {
    video.current?.pause();
    toFrame();
    if (small) open();
    setPen(true);
  };
  const mark = () => video.current && markFrame(video.current, decodeURIComponent(src.split(/[?#]/)[0].split('/').pop() ?? ''));
  const markTitle = t(`Пометка к ${frames.clock(now)}`, `Note at ${frames.clock(now)}`) + (ink.place && !small ? t('\nИли обведи место прямо на кадре', '\nOr circle a spot right on the frame') : '');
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
    if (!full && !pen) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      // Esc в поле пометки только выходит из поля
      if (e.key !== 'Escape' || inMarkBar(e.target)) return;
      e.stopPropagation();
      if (pen) setPen(false);
      else close();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [full, pen]);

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
  // время с кадрами бежит там же: раз в четверть секунды, как меняется now, кадры бы прыгали
  const watch = useRef<HTMLElement>(null);
  const paint = () => {
    const v = video.current;
    const el = scrub.current;
    if (!v || !el) return;
    el.style.setProperty('--p', String(v.duration ? v.currentTime / v.duration : 0));
    const says = frames.clock(v.currentTime);
    if (watch.current && watch.current.textContent !== says) watch.current.textContent = says;
  };
  // каждая перерисовка ставит то же время, что и ролик
  useLayoutEffect(paint);
  useEffect(() => {
    if (!playing) return paint();
    let raf = 0;
    const tick = () => {
      paint();
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, small, frames.rate]);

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
      if (e.altKey || e.metaKey) step(k === 'arrowright' ? 1 : -1);
      else seek((video.current?.currentTime ?? 0) + (k === 'arrowright' ? 5 : -5));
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
        data-pen={ink.place ? '' : undefined}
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
            setPen(false);
            setPlaying(true);
            setStarted(true);
          }}
          onPause={(e) => {
            setPlaying(false);
            // встаём ровно на виденный кадр: иначе номер мог бы быть соседнего
            if (!e.currentTarget.ended) setNow(frames.settle() || e.currentTarget.currentTime);
          }}
          onEnded={() => setPlaying(false)}
        />
        {!small && (
          <Marker marks={ink} target={() => video.current} at={frameKey} frame={frame} still={!playing && (started || !poster)} auto armed={pen} hint={pen} dock={dock} onBegin={toFrame} onStep={step} onDone={() => setPen(false)} />
        )}
        {(full || embed) && <div ref={setDock} className="mk-dock is-over" />}

        {/* большая кнопка посередине, пока видео стоит */}
        {!playing && (
          <button className="videop-big" onClick={toggle} aria-label={t('Смотреть', 'Play')} title={t('Смотреть  Пробел', 'Play  Space')}>
            <PlayGlyph playing={false} size={small ? 22 : 30} />
          </button>
        )}

        {started && !playing && frame && (
          marks ? (
            <button type="button" className="videop-frame" onClick={mark} title={t('Имя этого кадра: назови его Claude. Нажми — встанет над полем ответа.\nПо одному кадру: ⌥ или ⌘ и ← →', 'The name of this frame: say it to Claude. Click to put it above the reply field.\nOne frame at a time: ⌥ or ⌘ with ← →')}>
              {t('кадр', 'frame')} <b>{frame}</b>
            </button>
          ) : (
            <span className="videop-frame">
              {t('кадр', 'frame')} <b>{frame}</b>
            </span>
          )
        )}
        {!started && dur > 0 && (
          <span className="videop-len" aria-hidden>
            {fmtClock(dur)}
          </span>
        )}

        {small && marks && started && (
          <button type="button" className="videop-open is-mark" onClick={mark} title={markTitle} aria-label={t('Пометка', 'Note')}>
            <Icon name="comment" size={15} />
          </button>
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
              aria-valuetext={`${frames.clock(now)} / ${frames.length(dur)}`}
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
              {/* неотправленные пометки: точка ведёт на свой кадр */}
              {!small &&
                dur > 0 &&
                Object.entries(ink.kept).map(([k, x]) => (
                  <button
                    key={k}
                    type="button"
                    className="mk-tick"
                    style={{ left: `${(x.sec / dur) * 100}%` }}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={() => {
                      const v = video.current;
                      if (!v) return;
                      v.pause();
                      v.currentTime = x.sec;
                      setNow(x.sec);
                      paint();
                      // поле этого кадра появится после перерисовки — курсор сразу в него
                      window.setTimeout(() => stage.current?.parentElement?.querySelector<HTMLElement>('.mk-bar textarea')?.focus({ preventScroll: true }), 80);
                    }}
                    title={t(`Не отправлено: пометка к ${frames.clock(x.sec)}`, `Not sent: note at ${frames.clock(x.sec)}`)}
                    aria-label={t(`К неотправленной пометке, ${frames.clock(x.sec)}`, `To the unsent note, ${frames.clock(x.sec)}`)}
                  />
                ))}
              <span className="videop-knob" aria-hidden />
              {hover != null && dur > 0 && (
                <span className="audiop-tip" aria-hidden>
                  {frames.clock(hover * dur)}
                </span>
              )}
            </div>
            <div className="audiop-bar">
              <div className="audiop-transport">
                {!small && <SkipButton onSkip={() => seek(now - 5)} onFrame={() => step(-1)} />}
                <button className="audiop-play" onClick={toggle} aria-label={playing ? t('Пауза', 'Pause') : t('Смотреть', 'Play')} title={playing ? t('Пауза  Пробел', 'Pause  Space') : t('Смотреть  Пробел', 'Play  Space')}>
                  <PlayGlyph playing={playing} />
                </button>
                {!small && <SkipButton forward onSkip={() => seek(now + 5)} onFrame={() => step(1)} />}
              </div>
              <span className="audiop-time">
                <b ref={watch} />
                <i>{dur ? frames.length(dur) : '—'}</i>
              </span>
              <span className="audiop-gap" />
              <div className="audiop-tools">
                {marks && !small && (
                  <button type="button" className="audiop-ic" onClick={mark} title={markTitle} aria-label={t('Пометка', 'Note')}>
                    <Icon name="comment" size={18} stroke={1.7} />
                  </button>
                )}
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
      {!full && !embed && !small && <div ref={setDock} className="mk-dock" />}
    </div>
  );
}
