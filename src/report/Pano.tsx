import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { MediaRef } from '../types';
import { useT } from '../store';
import { clamp, media, NOMEDIA } from '../lib';
import { Icon } from '../ui/Icon';
import { Ico } from './CompareBoard';
import './compare-skin.css';

/**
 * Панорама 360 изнутри (pano-inside, 24.12.2026). Слова пользователя: «мне на нее смотреть, как она есть? Мне ж проще в ней понаходиться».
 * Картинка — развёртка 2:1 (вся сфера: ширина 360°, высота 180°). Человек стоит в середине: тянет — поворачивает голову, щипок — приближает.
 * Вариантов может быть несколько: переключаются на месте, взгляд и приближение остаются.
 * Рисует видеокарта одним треугольником: для каждой точки окна считается луч и берётся место развёртки. Сторонних библиотек нет.
 * Оболочка — та же, что у доски сравнения (.cmp): кнопки вариантов, «На всё окно», справка по клавишам, меню правой кнопки.
 */
const VERT = `#version 300 es
in vec2 p; out vec2 q; void main(){ q = p; gl_Position = vec4(p, 0., 1.); }`;
const FRAG = `#version 300 es
precision highp float;
in vec2 q; out vec4 o;
uniform sampler2D t; uniform vec2 s; uniform vec2 r;
const float PI = 3.14159265359;
void main(){
  vec3 d = normalize(vec3(q * s, -1.));
  float c = cos(r.y), n = sin(r.y);
  d = vec3(d.x, c * d.y - n * d.z, n * d.y + c * d.z);
  float lon = atan(d.x, -d.z) + r.x;
  vec2 uv = vec2(lon / (2. * PI) + .5, .5 - asin(clamp(d.y, -1., 1.)) / PI);
  // на стыке краёв развёртки место прыгает с 1 на 0: без поправки там видна тонкая черта
  vec2 a = dFdx(uv), b = dFdy(uv);
  a.x -= round(a.x); b.x -= round(b.x);
  o = vec4(textureGrad(t, uv, a, b).rgb, 1.);
}`;

const HOME_FOV = 62; // угол зрения по высоте, градусы
const FOV_MIN = 18;
const FOV_MAX = 95;
const RAD = Math.PI / 180;
/** Сколько памяти видеокарты занимают картинки одной панорамы: развёртка 8192×4096 — около 180 МБ. Лишние давние отпускаем, наперёд грузим, только пока есть место. */
const MEM = 640e6;

type Look = { yaw: number; pitch: number; fov: number };
type Tex = { tex: WebGLTexture; bytes: number };

class Sphere {
  private gl: WebGL2RenderingContext;
  private uS: WebGLUniformLocation | null;
  private uR: WebGLUniformLocation | null;
  private pics = new Map<string, Tex>();
  constructor(private cvs: HTMLCanvasElement) {
    const gl = cvs.getContext('webgl2', { alpha: false, antialias: false });
    if (!gl) throw new Error('webgl2');
    this.gl = gl;
    const pr = gl.createProgram()!;
    for (const [kind, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]] as const) {
      const sh = gl.createShader(kind)!;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      gl.attachShader(pr, sh);
    }
    gl.linkProgram(pr);
    if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pr) ?? 'shader');
    gl.useProgram(pr);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const at = gl.getAttribLocation(pr, 'p');
    gl.enableVertexAttribArray(at);
    gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
    this.uS = gl.getUniformLocation(pr, 's');
    this.uR = gl.getUniformLocation(pr, 'r');
  }
  has(src: string) {
    return this.pics.has(src);
  }
  /** Картинка — в память видеокарты. Больше, чем она умеет, — уменьшаем. */
  put(src: string, img: ImageBitmap) {
    const gl = this.gl;
    const max = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE) as number, 8192);
    let from: ImageBitmap | HTMLCanvasElement = img;
    const k = Math.min(1, max / Math.max(img.width, img.height));
    const w = Math.max(1, Math.round(img.width * k));
    const h = Math.max(1, Math.round(img.height * k));
    if (k < 1) {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const g = c.getContext('2d')!;
      g.imageSmoothingQuality = 'high';
      g.drawImage(img, 0, 0, w, h);
      from = c;
    }
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, from);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const ext = gl.getExtension('EXT_texture_filter_anisotropic');
    if (ext) gl.texParameterf(gl.TEXTURE_2D, ext.TEXTURE_MAX_ANISOTROPY_EXT, 4);
    this.pics.set(src, { tex, bytes: w * h * 4 * 1.34 });
  }
  /** Влезет ли ещё одна такая же: наперёд грузим, только если ради неё не придётся выбросить другую. */
  room() {
    const all = [...this.pics.values()].map((p) => p.bytes);
    return all.reduce((a, c) => a + c, 0) + Math.max(0, ...all) <= MEM;
  }
  /** Отпустить давно не показанные, пока картинки не влезут в отведённую память. Показанная и последняя загруженная остаются. */
  trim(keep: string) {
    let sum = 0;
    for (const p of this.pics.values()) sum += p.bytes;
    for (const [src, p] of this.pics) {
      if (sum <= MEM) return;
      if (src === keep) continue;
      this.gl.deleteTexture(p.tex);
      this.pics.delete(src);
      sum -= p.bytes;
    }
  }
  draw(src: string, look: Look) {
    const p = this.pics.get(src);
    if (!p) return false;
    const { gl, cvs } = this;
    const k = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(cvs.clientWidth * k));
    const h = Math.max(1, Math.round(cvs.clientHeight * k));
    if (cvs.width !== w || cvs.height !== h) {
      cvs.width = w;
      cvs.height = h;
    }
    gl.viewport(0, 0, w, h);
    gl.bindTexture(gl.TEXTURE_2D, p.tex);
    const tan = Math.tan((look.fov * RAD) / 2);
    gl.uniform2f(this.uS, (tan * w) / h, tan);
    gl.uniform2f(this.uR, look.yaw, look.pitch);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    return true;
  }
  free() {
    for (const p of this.pics.values()) this.gl.deleteTexture(p.tex);
    this.pics.clear();
    // браузер держит не больше шестнадцати таких холстов на страницу: закрыли отчёт — место отдаём сразу.
    // Холст ещё на странице (сменились картинки) — он пригодится, его не трогаем.
    setTimeout(() => !this.cvs.isConnected && this.gl.getExtension('WEBGL_lose_context')?.loseContext());
  }
}

export function Pano({ items, caption, look }: { items: MediaRef[]; caption?: string; look?: { x: number; y: number } }) {
  const t = useT();
  const okLook = !!look && [look.x, look.y].every((v) => typeof v === 'number' && v >= 0 && v <= 1);
  const start = (): Look => ({ yaw: okLook ? (look!.x - 0.5) * 2 * Math.PI : 0, pitch: okLook ? (0.5 - look!.y) * Math.PI : 0, fov: HOME_FOV });
  const [cur, setCur] = useState(0); // что выбрано
  const [seen, setSeen] = useState(-1); // что уже видно: выбранное могло ещё не загрузиться
  const [bad, setBad] = useState<Record<number, boolean>>({});
  const [flat, setFlat] = useState(false); // видеокарта недоступна — показываем развёртку как есть
  const [moved, setMoved] = useState(false);
  const [touched, setTouched] = useState(false); // уже крутил — подсказка больше не нужна
  const [full, setFull] = useState(false);
  const [hold, setHold] = useState(0);
  const [help, setHelp] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const ball = useRef<Sphere | null>(null);
  const view = useRef<Look>(start());
  const live = useRef({ cur, full, shown: '' });
  live.current.cur = cur;
  live.current.full = full;
  const raf = useRef(0);
  const glide = useRef({ x: 0, y: 0 });
  const held = useRef(new Set<string>());
  const last = useRef(0);

  /* ── рисуем только когда что-то изменилось: стоящая панорама компьютер не занимает ── */
  const frame = (now: number) => {
    raf.current = 0;
    const v = view.current;
    const dt = Math.min(50, now - (last.current || now)) / 1000;
    last.current = now;
    const g = glide.current;
    const spin = 1.5 * (v.fov / HOME_FOV) * dt;
    const h = held.current;
    if (h.has('ArrowLeft')) v.yaw -= spin;
    if (h.has('ArrowRight')) v.yaw += spin;
    if (h.has('ArrowUp')) v.pitch += spin;
    if (h.has('ArrowDown')) v.pitch -= spin;
    // отпустил на ходу — голова доворачивается и быстро замирает
    v.yaw += g.x * dt;
    v.pitch += g.y * dt;
    const f = Math.exp(-dt * 7);
    g.x *= f;
    g.y *= f;
    if (Math.abs(g.x) + Math.abs(g.y) < 0.01) g.x = g.y = 0;
    v.pitch = clamp(v.pitch, -Math.PI / 2, Math.PI / 2);
    ball.current?.draw(live.current.shown, v);
    if (g.x || g.y || h.size) wake();
    else last.current = 0;
  };
  const wake = () => {
    if (!raf.current) raf.current = requestAnimationFrame(frame);
  };
  const touch = () => {
    setTouched(true);
    setMoved(true);
  };
  const reset = () => {
    glide.current = { x: 0, y: 0 };
    view.current = start();
    setMoved(false);
    wake();
  };

  /* ── картинки: первая сразу, остальные следом, чтобы переключались без ожидания ── */
  const key = items.map((i) => i.src).join('\n');
  useEffect(() => {
    const cvs = canvas.current;
    if (!cvs || NOMEDIA) return;
    let dead = false;
    const make = () => {
      try {
        ball.current = new Sphere(cvs);
      } catch {
        ball.current = null;
        setFlat(true);
      }
    };
    make();
    const next = async () => {
      // выбранная — первой, потом по порядку
      const at = live.current.cur;
      for (const i of [at, ...items.map((_, k) => k).filter((k) => k !== at)]) if (!dead && (i === at || ball.current?.room())) await show(i, false);
    };
    void next();
    // видеокарта сбросилась (сон, другая программа) — собираем заново
    const lost = (e: Event) => e.preventDefault();
    const back = () => {
      if (dead) return;
      make();
      void next();
    };
    cvs.addEventListener('webglcontextlost', lost);
    cvs.addEventListener('webglcontextrestored', back);
    const ro = new ResizeObserver(() => wake());
    ro.observe(cvs);
    return () => {
      dead = true;
      ro.disconnect();
      cvs.removeEventListener('webglcontextlost', lost);
      cvs.removeEventListener('webglcontextrestored', back);
      cancelAnimationFrame(raf.current);
      raf.current = 0;
      ball.current?.free();
      ball.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const show = async (i: number, chosen = true) => {
    const src = items[i]?.src;
    const b = ball.current;
    if (!src || !b) return;
    if (!b.has(src)) {
      try {
        // картинку разбираем в стороне от страницы: развёртка 8192×4096 иначе подвешивает её на полсекунды.
        // Не img.decode(): он ждёт показа страницы и в скрытой панели молчит без конца
        const r = await fetch(media(src));
        if (!r.ok) throw new Error(String(r.status));
        const img = await createImageBitmap(await r.blob());
        if (ball.current === b && !b.has(src)) b.put(src, img);
        img.close();
        if (ball.current !== b) return;
      } catch {
        return setBad((x) => ({ ...x, [i]: true }));
      }
    }
    // пока грузилась, могли выбрать другую: показываем только ту, что выбрана сейчас
    if (live.current.cur === i && (chosen || live.current.shown !== src)) {
      live.current.shown = src;
      setSeen(i);
      wake();
    }
    b.trim(live.current.shown);
  };
  const pick = (i: number) => {
    if (i < 0 || i >= items.length) return;
    live.current.cur = i;
    setCur(i);
    void show(i);
  };

  /* ── поворот и приближение ── */
  const zoomBy = (k: number) => {
    view.current.fov = clamp(view.current.fov * k, FOV_MIN, FOV_MAX);
    touch();
    wake();
  };
  const fingers = useRef(new Map<number, { x: number; y: number }>());
  const speed = useRef({ x: 0, y: 0, at: 0 });
  const span = () => {
    const [a, b] = [...fingers.current.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  };
  const onDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || flat || (e.target as HTMLElement).closest('.cmp-help')) return;
    glide.current = { x: 0, y: 0 };
    speed.current = { x: 0, y: 0, at: e.timeStamp };
    fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* указатель уже отпущен */
    }
  };
  const onMove = (e: React.PointerEvent) => {
    const p = fingers.current.get(e.pointerId);
    if (!p || !stage.current) return;
    const before = span();
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    if (!dx && !dy) return;
    fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const v = view.current;
    if (fingers.current.size > 1) {
      const after = span();
      if (before && after) zoomBy(before / after);
      return;
    }
    // место под курсором едет вместе с курсором
    const k = (v.fov * RAD) / stage.current.clientHeight;
    v.yaw -= dx * k;
    v.pitch = clamp(v.pitch + dy * k, -Math.PI / 2, Math.PI / 2);
    const dt = Math.max(8, e.timeStamp - speed.current.at) / 1000;
    speed.current = { x: speed.current.x * 0.6 - (0.4 * dx * k) / dt, y: speed.current.y * 0.6 + (0.4 * dy * k) / dt, at: e.timeStamp };
    if (!touched || !moved) touch();
    wake();
  };
  const onUp = (e: React.PointerEvent) => {
    if (!fingers.current.delete(e.pointerId) || fingers.current.size) return;
    const s = speed.current;
    if (e.timeStamp - s.at > 60 || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    glide.current = { x: clamp(s.x, -2, 2), y: clamp(s.y, -1, 1) };
    wake();
  };
  // как у доски сравнения: щипок и колесо с ⌘ приближают всегда, простое колесо — только на всё окно (в отчёте оно листает отчёт)
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey || live.current.full)) return;
      e.preventDefault();
      zoomBy(Math.exp(e.deltaY * (e.ctrlKey ? 0.012 : 0.0025)));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ── на всё окно: тот же верхний слой, что у доски сравнения ── */
  const openFull = () => {
    setHold(root.current?.offsetHeight ?? 0);
    setFull(true);
  };
  useLayoutEffect(() => {
    const el = root.current;
    if (!full || !el) return;
    try {
      el.showPopover?.();
    } catch {
      /* старый браузер */
    }
    el.focus();
    return () => {
      try {
        if (el.matches(':popover-open')) el.hidePopover();
      } catch {
        /* уже закрыто */
      }
    };
  }, [full]);
  useEffect(() => {
    if (!full && !help) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      if (help) setHelp(false);
      else setFull(false);
    };
    window.addEventListener('keydown', onEsc, true);
    return () => window.removeEventListener('keydown', onEsc, true);
  }, [full, help]);

  const onKey = (e: React.KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const c = e.code;
    const digit = Number(/^Digit([1-9])$/.exec(c)?.[1] ?? 0);
    const arrow = /^Arrow/.test(c);
    // Enter на кнопке — нажать её, а не раскрыть панораму
    if (c === 'Enter' && (e.target as HTMLElement).closest('button')) return;
    if (!(arrow || digit || ['KeyZ', 'Enter', 'Equal', 'Minus'].includes(c) || e.key === '?')) return;
    e.stopPropagation();
    e.preventDefault();
    if (e.key === '?') return setHelp((h) => !h);
    if (arrow) {
      if (flat) return;
      // короткое нажатие тоже поворачивает: первый толчок сразу, дальше — пока держишь
      if (!held.current.has(c)) {
        const v = view.current;
        const d = 0.06 * (v.fov / HOME_FOV);
        if (c === 'ArrowLeft') v.yaw -= d;
        else if (c === 'ArrowRight') v.yaw += d;
        else v.pitch += c === 'ArrowUp' ? d : -d;
      }
      held.current.add(c);
      touch();
      return wake();
    }
    if (c === 'KeyZ') return reset();
    if (c === 'Equal') return zoomBy(0.85);
    if (c === 'Minus') return zoomBy(1 / 0.85);
    if (c === 'Enter') return full ? setFull(false) : openFull();
    if (digit) pick(digit - 1);
  };

  const name = (i: number) => items[i].label ?? String(i + 1);
  const keys: [string, string][] = [
    ['Enter', t('раскрыть на всё окно и свернуть', 'full window on and off')],
    ['← → ↑ ↓', t('осмотреться', 'look around')],
    ['+ −', t('ближе, дальше', 'closer, further')],
    ...((items.length > 1 ? [[`1–${items.length}`, t('другой вариант, взгляд остаётся на месте', 'another variant, the view stays')]] : []) as [string, string][]),
    ['Z', t('смотреть, как в начале', 'back to the first view')],
  ];

  return (
    <figure className="b-cmp b-pano">
      <div className="b-cmp-slot" style={full && hold ? { height: hold } : undefined}>
        <div ref={root} className="cmp" data-full={full || undefined} popover={full ? 'manual' : undefined} tabIndex={0} onKeyDown={onKey} onKeyUp={(e) => held.current.delete(e.code)} onBlur={() => held.current.clear()}>
          <div className="cmp-bar cmp-top">
            {items.length > 1 && (
              <div className="cmp-chips">
                {items.map((it, i) => (
                  <button key={i} type="button" className={`cmp-chip is-track${cur === i ? ' on' : ''}`} aria-pressed={cur === i} onClick={() => pick(i)} title={bad[i] ? t('Картинка не открылась', 'The picture did not open') : `${name(i)} (${i + 1})`}>
                    <b>{bad[i] ? '!' : i + 1}</b>
                    {it.label && <span>{it.label}</span>}
                  </button>
                ))}
              </div>
            )}
            <span className="cmp-space" />
            {moved && !flat && (
              <button type="button" className="cmp-icon" onClick={reset} aria-label={t('Как в начале', 'First view')} title={t('Смотреть, как в начале (Z)', 'Back to the first view (Z)')}>
                <Ico d="M3 8a5 5 0 1 0 1.6-3.7M4.4 1.9v2.6H7" />
              </button>
            )}
            <button type="button" className={`cmp-icon${help ? ' on' : ''}`} onClick={() => setHelp(!help)} aria-label={t('Клавиши', 'Keys')} title={t('Клавиши и жесты', 'Keys and gestures')}>
              <Icon name="keyboard" size={16} />
            </button>
            <button type="button" className="cmp-icon is-full" onClick={() => (full ? setFull(false) : openFull())} aria-label={full ? t('Свернуть', 'Exit full window') : t('На всё окно', 'Full window')} title={full ? t('Свернуть (Esc)', 'Exit (Esc)') : t('На всё окно, Enter', 'Full window, Enter')}>
              <Ico d={full ? 'M6.5 2.5v4h-4M9.5 13.5v-4h4M6.5 6.5 2.5 2.5M9.5 9.5l4 4' : 'M9.5 2.5h4v4M6.5 13.5h-4v-4M13.5 2.5 9.5 6.5M2.5 13.5l4-4'} />
            </button>
          </div>
          <div ref={stage} className={`cmp-stage pano-stage${flat ? ' is-flat' : ''}`} style={{ ['--cols' as string]: 1, ['--box' as string]: flat ? 2 : 16 / 9 }} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={(e) => fingers.current.delete(e.pointerId)}>
            <div className="cmp-tile">
              {/* сама картинка лежит под холстом: по ней работает меню правой кнопки, и она видна, если видеокарта недоступна */}
              {!NOMEDIA && <img src={media(items[seen < 0 ? cur : seen].src)} alt={name(seen < 0 ? cur : seen)} draggable={false} />}
              <canvas ref={canvas} data-ready={seen >= 0 ? seen : undefined} />
              {!touched && !flat && seen >= 0 && (
                <span className="cmp-tag pano-hint">
                  <Ico d="M1.8 8c0-1.7 2.8-3 6.2-3s6.2 1.3 6.2 3-2.8 3-6.2 3M9.8 8.9 7.7 11l2.1 2.1" />
                  360°
                </span>
              )}
              {bad[cur] && <span className="cmp-tag pano-hint">{t('Картинка не открылась', 'The picture did not open')}</span>}
            </div>
            {help && (
              <div className="cmp-help" onPointerDown={(e) => e.stopPropagation()}>
                <b>{t('Клавиши — когда панорама выбрана', 'Keys — while the panorama is focused')}</b>
                <dl>
                  {keys.map(([k, d]) => (
                    <div key={k}>
                      <dt>{k}</dt>
                      <dd>{d}</dd>
                    </div>
                  ))}
                </dl>
                <p>{t('Тяни картинку — повернёшь голову. Приблизить — щипок на трекпаде или колесо с ⌘.', 'Drag the picture to turn your head. Zoom with a pinch or ⌘ + wheel.')}</p>
              </div>
            )}
          </div>
        </div>
      </div>
      {caption && <figcaption>{caption}</figcaption>}
    </figure>
  );
}
