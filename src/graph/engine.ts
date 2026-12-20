/**
 * Движок графа: раскладка d3-force, камера с пружинами, отрисовка.
 *
 * Пузыри — обычные DOM-элементы (иначе не работает материал через backdrop-filter),
 * движок только двигает их через transform. Связи и световые поля кластеров рисуются
 * на одном canvas под пузырями. Кадр считается только когда что-то реально движется.
 */
import { forceCollide, forceLink, forceManyBody, forceSimulation, type Simulation } from 'd3-force';
import { clamp, hash01 } from '../lib';
import { packGroups } from './pack';

export interface NodeIn {
  id: string;
  r: number;
  cluster: string;
  hue: number;
  /** Шаг цели (решение 277): id цели, номер шага (с нуля) и сколько их — шаг стоит на орбите вокруг цели. */
  parent?: string;
  slot?: number;
  slots?: number;
}
export interface ClusterIn {
  key: string;
  hue: number;
  /** Порядок по кругу (или по оси времени). */
  order: number;
  gray?: boolean;
  /** Своё место группы: пользователь поставил её сам, и она стоит там, пока он её не сдвинет. */
  pos?: { x: number; y: number };
}
export interface LinkIn {
  from: string;
  to: string;
  kind: 'depends' | 'continues' | 'part' | 'related';
  /** Связь додумана Claude — рисуется со знаком вопроса. */
  guess?: boolean | string;
  disputed?: boolean;
  /** Связь уже отработала (ждать больше нечего): видна только у пузыря под курсором. */
  quiet?: boolean;
}

interface N extends NodeIn {
  x: number;
  y: number;
  vx: number;
  vy: number;
  fx?: number | null;
  fy?: number | null;
  el: HTMLElement | null;
  a: number; // появление 0..1
  av: number;
  at: number; // цель появления
  delay: number;
  shown: boolean;
  /** Оттенок, который сейчас показан (пузырь тащат к чужой группе — цвет перетекает), и куда он плывёт. */
  th?: number;
  tw?: number;
  hs?: number;
  /** Насыщенность на переходе (1 — как всегда): далёкие цвета перетекают через приглушённый, а не радугой. */
  cc?: number;
  cw?: number;
  cs?: number;
  /** Пузырь проявляется или гаснет на ленте времени: прозрачностью и масштабом от 0,6, без пружины и без разлёта. */
  fade?: boolean;
  /** Прозрачность, которая сейчас записана в пузырь (fade). */
  fo?: string;
  /** У пузыря уже есть своё место в группе: проявится там же, если оно свободно. */
  placed?: boolean;
  body?: HTMLElement | null;
  cap?: HTMLElement | null;
  /** Что уже записано в пузырь: место (transform) и масштаб (--s). Не изменилось — не пишем: каждая запись — пересчёт стиля. */
  tf?: string;
  ss?: number;
}
interface C extends ClusterIn {
  x: number;
  y: number;
  R: number;
  /** Свёрнутая группа стоит каплей: тело размером с пузырь, расстановка групп её не раздвигает. */
  drop?: boolean;
  cx: number;
  cy: number;
  cr: number;
  n: number;
  ls?: number;
  el: HTMLElement | null;
  /** Видимость светового поля: группа опустела — поле гаснет, а не пропадает в один кадр. */
  ga: number;
  th?: number;
  tw?: number;
  hs?: number;
  /** Место уже считалось (новую группу ставим сразу, а не везём из угла). */
  geo?: boolean;
  /** До этого времени центр и край группы догоняют расчёт плавно, а не прыгают. */
  soft?: number;
  /** Радиус по всем пузырям группы, и скрытым тоже: им ставится группа, в которой сейчас никого не видно. */
  Rall: number;
  /** «Дом» группы — где она стоит без ленты времени, и её радиус там. Лента не двигает группы с дома без нужды. */
  hx: number;
  hy: number;
  R0: number;
  /** Куда группа мягко едет (вместе со своими пузырями): расступается, когда в прошлом ей нужно больше места. */
  gx: number;
  gy: number;
}

/** Радиус группы по площади её пузырей. */
const radiusFor = (area: number) => Math.sqrt(area) * 1.12 + 18;
/** Сколько воздуха оставить между группами, когда на ленте времени одна из них выросла. */
const SPREAD_GAP = 40;

/** Жидкая шейка: от группы к пузырю или к другой группе. Тянется от ближайшего пузыря группы (у круга группы на экране
    нет края) и держится, пока зазор меньше tear пикселей: истончается посередине до точки и там рвётся.
    grow — как сильно шейка уже «набрала» себя (0..1): с первых пикселей она нарастает, а не появляется сразу. */
export interface Goo {
  from: string;
  node?: string;
  to?: string;
  /** Пузырь группы, от которого тянется шейка. Не задан — ближайший, выбирается один раз, чтобы шейка не перескакивала. */
  anchor?: string;
  grow?: number;
  tear?: number;
}
interface GooLive extends Goo {
  hw?: number;
  /** Скорость толщины: толщина идёт пружиной — прилипая, нитка чуть «булькает» с перехлёстом (решение 259). */
  hv?: number;
  th?: number;
  /** Группа к группе: живые шейки между парами пузырей «a|b», у каждой своя толщина — ушедшая из досягаемости тает. */
  links?: Map<string, { a: string; b: string; hw?: number; hv?: number; th?: number }>;
}
interface Drip {
  /** Пузырь, в который втягивается остаток шейки. */
  at: string;
  ux: number;
  uy: number;
  len: number;
  r: number;
  t0: number;
}
interface Drop {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  hue: number;
  t0: number;
}

/** Расстояние между оттенками по кругу, со знаком: куда и насколько повернуть от a к b. */
// Коротким путём: в наборе цветов групп теперь есть и золотой, обходить жёлтое незачем — обход шёл радугой через весь круг.
export const hueDelta = (a: number, b: number) => (((b - a) % 360) + 540) % 360 - 180;
/** Оттенок на доле t пути от a к b — коротким путём. */
export const hueMix = (a: number, b: number, t: number) => (((a + hueDelta(a, b) * t) % 360) + 360) % 360;
interface L {
  s: N;
  t: N;
  kind: LinkIn['kind'];
  bend: number;
  guess: boolean;
  quiet: boolean;
}

export const K_MIN = 0.2;
export const K_MAX = 2.6;
export const LEVEL_0 = 0.5; // дальше — только кластеры
export const LEVEL_2 = 1.42; // ближе — описания и статусы

export const sizeScale = (k: number) => (k <= 1 ? k : Math.pow(k, 0.52));
export const levelOf = (k: number): 0 | 1 | 2 => (k < LEVEL_0 ? 0 : k < LEVEL_2 ? 1 : 2);

export interface EngineOpts {
  root: HTMLElement;
  canvas: HTMLCanvasElement;
  mirror: boolean;
  layout: 'ring' | 'row';
  onLevel: (l: 0 | 1 | 2, k: number) => void;
}

export class Engine {
  nodes: N[] = [];
  byId = new Map<string, N>();
  clusters: C[] = [];
  links: L[] = [];
  cam = { x: 0, y: 0, k: 1 };
  target = { x: 0, y: 0, k: 1 };
  w = 0;
  h = 0;
  pad = 16;
  dark = false;
  cm = 1;
  reduced = false;
  hover: string | null = null;
  inset = { top: 70, bottom: 66, left: 26, right: 26 };

  private sim: Simulation<N, undefined> | null = null;
  private raf = 0;
  /** Идёт кадр: просьба о новом кадре изнутри него не заводит второй цикл, а продлевает этот (решение 258). */
  private inFrame = false;
  private again = false;
  private last = 0;
  private rate = 22;
  private vel = { x: 0, y: 0 };
  private coasting = false;
  private gestureTimer = 0;
  private level: 0 | 1 | 2 = 1;
  /** Слой пузырей и что в него уже записано (сдвиг и масштаб всего слоя). */
  private layer: HTMLElement | null = null;
  private layerTf = '';
  /** На экране много пузырей сразу — стекло без размытия фона (data-crowd). */
  private crowd = false;
  private ctx: CanvasRenderingContext2D;
  private dpr = 1;
  private started = false;
  private neighbors = new Map<string, Set<string>>();
  private dead = false;
  private dtLast = 1 / 60;
  /** Жидкие мостики, пока что-то тащат: под пузырями, цвета своих групп. */
  private goo = new Map<string, GooLive>();
  private drops: Drop[] = [];
  /** Группа пузыря, которого тащат: её центр, название и край стоят, как в миг захвата. */
  private pin: { key: string; cx: number; cy: number; cr: number } | null = null;
  /** Шейка порвалась — её остаток втягивается обратно в группу. */
  private drips: Drip[] = [];
  /** Круги по краю принявшей группы после слияния (решение 253). */
  private ripples: { x: number; y: number; r: number; hue: number; t0: number }[] = [];
  /** Свёрнутые группы (решение 271): их название видно, даже когда пузырей нет. */
  folded = new Set<string>();
  /** Последняя снятая слизь «группа к группе» — её подхватывает слияние, чтобы шейки не мигнули. */
  private lastLinks: GooLive | null = null;
  private ghosts: { x: number; y: number; r: number; hue: number; gray: boolean; ga: number }[] = [];
  /** Пузыри, скрытые лентой времени: в силах не участвуют. */
  private hiddenIds = new Set<string>();
  private cmap = new Map<string, C>();
  constructor(private o: EngineOpts) {
    this.ctx = o.canvas.getContext('2d')!;
  }

  destroy() {
    this.dead = true;
    cancelAnimationFrame(this.raf);
    this.sim?.stop();
  }

  /* ───────────── данные ───────────── */

  /**
   * Новый состав графа. keep — состав сменился из-за ленты времени (открыли, закрыли, двигают): группы остаются на своих
   * местах, видимые пузыри не трогаются, новые встают в свободное место своей группы и проявляются, силы не разогреваются.
   * Раньше на открытии ленты граф раскладывался заново по размеру всех пузырей, включая скрытые: группы разлетались,
   * а скрытые пузыри расталкивали видимые.
   */
  setData(nodes: NodeIn[], clusters: ClusterIn[], links: LinkIn[], intro: boolean, opts: { keep?: boolean; hidden?: Set<string> } = {}) {
    const firstTime = !this.started;
    const keep = !!opts.keep && !firstTime;
    if (opts.hidden) this.hiddenIds = opts.hidden;
    const hidden = this.hiddenIds;
    const prev = this.byId;
    const next = new Map<string, N>();
    const prevAlpha = this.sim?.alpha() ?? 0;

    // 1. кластеры: радиус по суммарной площади пузырей — видимых (по нему держится группа) и всех (по нему ставится пустая)
    const area = new Map<string, number>();
    const seen = new Map<string, number>();
    const count = new Map<string, number>();
    for (const n of nodes) {
      count.set(n.cluster, (count.get(n.cluster) ?? 0) + 1);
      const a = Math.pow(n.r + this.pad, 2);
      area.set(n.cluster, (area.get(n.cluster) ?? 0) + a);
      if (!hidden.has(n.id)) seen.set(n.cluster, (seen.get(n.cluster) ?? 0) + a);
    }
    const had = new Set(this.clusters.map((c) => c.key));
    const cs: C[] = clusters
      .filter((c) => area.has(c.key))
      .sort((a, b) => a.order - b.order)
      .map((c) => {
        const old = this.clusters.find((x) => x.key === c.key);
        const drop = !seen.has(c.key) && this.folded.has(c.key);
        const R = seen.has(c.key) ? radiusFor(seen.get(c.key)!) : drop ? this.dropR(count.get(c.key) ?? 1) + this.pad : 0;
        const Rall = radiusFor(area.get(c.key)!);
        const x = old?.x ?? 0;
        const y = old?.y ?? 0;
        return { ...c, R, Rall, drop, x, y, cx: old?.cx ?? 0, cy: old?.cy ?? 0, cr: old?.cr ?? R, n: 0, el: old?.el ?? null, ga: old?.ga ?? (this.started ? 0 : 1), th: old?.th, tw: old?.tw, geo: old?.geo, soft: this.started ? performance.now() + 700 : 0, hx: old?.hx ?? x, hy: old?.hy ?? y, R0: old?.R0 ?? 0, gx: old?.gx ?? x, gy: old?.gy ?? y };
      });
    if (keep) this.placeFresh(cs, had);
    else {
      const was = new Map(cs.map((c) => [c, { x: c.x, y: c.y }]));
      this.placeClusters(cs);
      for (const c of cs) {
        c.hx = c.gx = c.x;
        c.hy = c.gy = c.y;
        c.R0 = c.R;
        // Группа, которая уже стояла на экране, к новому месту едет целиком со своими пузырями, а не перескакивает:
        // соседка похудела — остальные плавно подъезжают к ней (пузырь graph-gaps).
        if (!firstTime && had.has(c.key) && !this.reduced) {
          c.x = was.get(c)!.x;
          c.y = was.get(c)!.y;
        }
      }
    }
    // группа исчезла из данных (её соединили с другой или последний пузырь ушёл) — её свет догорает, а не пропадает в кадр
    for (const old of this.clusters) {
      if (cs.some((c) => c.key === old.key) || old.ga < 0.02 || !old.cr) continue;
      this.ghosts.push({ x: old.cx, y: old.cy, r: old.cr, hue: old.th ?? old.hue, gray: !!old.gray, ga: old.ga });
    }
    this.clusters = cs;
    const cById = new Map(cs.map((c) => [c.key, c]));
    this.cmap = cById;

    // 2. узлы: старые остаются на местах, новые рождаются у центра своего кластера
    const revealed: N[] = [];
    for (const n of nodes) {
      const old = prev.get(n.id);
      const c = cById.get(n.cluster)!;
      const at = hidden.has(n.id) ? 0 : 1;
      if (old) {
        if (!n.parent) delete old.parent;
        Object.assign(old, n);
        if (old.at !== at) {
          old.at = at;
          old.fade = true;
          if (at) revealed.push(old);
        }
        next.set(n.id, old);
      } else {
        const ang = hash01(n.id, 1) * Math.PI * 2;
        const rad = Math.sqrt(hash01(n.id, 2)) * (c.R || c.Rall) * 0.6;
        // рождение шага (решение 277): новый шаг цели появляется из самой цели и вылетает на свою орбиту
        const mom = n.parent ? (next.get(n.parent) ?? prev.get(n.parent)) : undefined;
        const fresh: N = {
          ...n,
          x: mom ? mom.x + Math.cos(ang) * 4 : c.x + Math.cos(ang) * rad,
          y: mom ? mom.y + Math.sin(ang) * 4 : c.y + Math.sin(ang) * rad,
          vx: 0,
          vy: 0,
          el: null,
          a: 0,
          av: 0,
          at,
          delay: 0,
          shown: false,
          // на ленте времени новый пузырь проявляется в свободном месте группы; в обычной жизни — как раньше
          fade: keep,
          placed: !keep,
        };
        next.set(n.id, fresh);
        if (keep && at) revealed.push(fresh);
      }
    }
    this.byId = next;
    this.nodes = [...next.values()];

    this.links = [];
    this.neighbors.clear();
    for (const l of links) {
      const s = next.get(l.from);
      const t = next.get(l.to);
      if (!s || !t) continue;
      this.links.push({ s, t, kind: l.kind, bend: (hash01(l.from + l.to) - 0.5) * 0.28, guess: !!(l.guess || l.disputed), quiet: !!l.quiet });
      if (!this.neighbors.has(s.id)) this.neighbors.set(s.id, new Set());
      if (!this.neighbors.has(t.id)) this.neighbors.set(t.id, new Set());
      this.neighbors.get(s.id)!.add(t.id);
      this.neighbors.get(t.id)!.add(s.id);
    }

    // 3. силы — только между видимыми пузырями
    if (keep) {
      this.placeRevealed(revealed);
      this.spread();
    }
    const sim = this.buildSim();

    if (firstTime) {
      for (let i = 0; i < 340; i++) sim.tick();
      this.measure();
      this.updateClusterGeometry();
      this.fit(false);
      const all = this.nodes;
      for (const n of all) {
        if (intro && !this.reduced) {
          const d = Math.hypot(n.x - this.cam.x, n.y - this.cam.y);
          n.a = 0;
          n.delay = 80 + d * 0.42 + hash01(n.id, 3) * 90;
        } else n.a = n.at;
      }
      this.started = true;
    } else if (keep) {
      // видимые пузыри стоят: силы не разогреваются, лишь чуть-чуть — когда кто-то встал рядом
      sim.alpha(Math.max(prevAlpha, revealed.length ? 0.08 : 0));
    } else {
      sim.alpha(0.55);
    }
    this.request();
  }

  /** Симуляция по видимым пузырям. Скрытые в ней не участвуют: не толкают видимых и не держат для себя места. */
  private buildSim() {
    this.sim?.stop();
    const live = this.nodes.filter((n) => n.at > 0);
    const cmap = this.cmap;
    const links = this.links.filter((l) => l.s.at > 0 && l.t.at > 0);
    const sim = forceSimulation<N>(live)
      .alphaDecay(0.035)
      .velocityDecay(0.42)
      // к центру своей группы; центр читается на каждом шаге — группа может ехать вместе со своими пузырями
      .force('home', (alpha: number) => {
        for (const n of live) {
          const c = cmap.get(n.cluster);
          if (!c) continue;
          n.vx += (c.x - n.x) * 0.11 * alpha;
          n.vy += (c.y - n.y) * 0.11 * alpha;
        }
      })
      // отталкивание — только среди ближних соседей: дальнее расталкивало шары через границы групп
      .force('charge', forceManyBody<N>().strength(-18).distanceMax(120))
      .force('collide', forceCollide<N>((n) => n.r + this.pad / 2).strength(0.92).iterations(3))
      // загон: шар, вышедший за круг своей группы, мягко возвращается внутрь — группы не перемешиваются
      .force('pen', (alpha: number) => {
        for (const n of live) {
          if (n.fx != null) continue;
          const c = cmap.get(n.cluster);
          if (!c || !c.R) continue;
          const dx = n.x - c.x;
          const dy = n.y - c.y;
          const d = Math.hypot(dx, dy) || 1;
          const out = d + n.r - c.R;
          if (out <= 0) continue;
          const k = Math.min(1, out / 40) * 0.6 * alpha;
          n.vx = (n.vx ?? 0) - (dx / d) * out * k;
          n.vy = (n.vy ?? 0) - (dy / d) * out * k;
        }
      })
      // капля свёрнутой группы — такое же тело, как пузырь: чужие пузыри в неё упираются и толкают её
      .force('drop', () => {
        if (!this.folded.size) return;
        const wait = this.joinTarget();
        for (const { c, r } of this.foldDrops()) {
          if (this.held?.key === c.key) continue;
          for (const n of live) {
            if (n.cluster === c.key || n.a < 0.5) continue;
            // капля, к которой несут группу, ждёт её: пузыри несомой группы в неё заходят, а не отталкивают
            if (c.key === wait && n.cluster === this.held?.key) continue;
            const dx = n.x - c.x;
            const dy = n.y - c.y;
            const d = Math.hypot(dx, dy) || 0.01;
            const min = n.r + r + this.pad / 2;
            if (d >= min) continue;
            const push = (min - d) * 0.5;
            const wn = n.fx != null ? 0 : 0.7;
            n.x += (dx / d) * push * wn;
            n.y += (dy / d) * push * wn;
            this.shiftCluster(c, -(dx / d) * push * (1 - wn), -(dy / d) * push * (1 - wn));
          }
        }
      })
      // орбита (решение 277): шаги цели встают вокруг неё по кругу, по порядку по часовой, начиная сверху
      .force('orbit', (alpha: number) => {
        for (const n of live) {
          if (!n.parent || n.fx != null) continue;
          const g = this.byId.get(n.parent);
          if (!g || g.at <= 0 || g.cluster !== n.cluster) continue;
          const slots = Math.max(1, n.slots ?? 1);
          const a = -Math.PI / 2 + ((n.slot ?? 0) * 2 * Math.PI) / slots;
          const R = g.r + n.r + 22 + Math.max(0, slots - 6) * 4;
          n.vx += (g.x + Math.cos(a) * R - n.x) * 0.5 * alpha;
          n.vy += (g.y + Math.sin(a) * R - n.y) * 0.5 * alpha;
        }
      })
      .force(
        'link',
        forceLink<N, { source: N; target: N; kind: string }>(links.map((l) => ({ source: l.s, target: l.t, kind: l.kind })))
          .distance((l) => l.source.r + l.target.r + 34)
          // связь между группами только рисуется и шары через границу не тянет
          .strength((l) => (l.source.cluster === l.target.cluster ? 0.16 : 0)),
      )
      .stop();
    this.sim = sim;
    return sim;
  }

  /** Группы, которых раньше не было (на ленте времени — темы, где всё уже принято): по кругу, в стороне от стоящих. */
  private placeFresh(cs: C[], had: Set<string>) {
    const fresh = cs.filter((c) => !had.has(c.key));
    if (!fresh.length) return;
    const tmp = cs.map((c) => ({ ...c }));
    this.placeClusters(tmp);
    const rad = (c: C) => c.R || c.Rall;
    const fixed: C[] = cs.filter((c) => had.has(c.key));
    for (const c of fresh) {
      const t = tmp[cs.indexOf(c)];
      c.x = t.x;
      c.y = t.y;
      for (let it = 0; it < 80; it++) {
        let moved = false;
        for (const o of fixed) {
          const dx = c.x - o.x;
          const dy = c.y - o.y;
          const d = Math.hypot(dx, dy) || 1;
          const min = rad(c) + rad(o) + 64;
          if (d >= min) continue;
          c.x += (dx / d) * (min - d);
          c.y += (dy / d) * (min - d);
          moved = true;
        }
        if (!moved) break;
      }
      c.hx = c.gx = c.x;
      c.hy = c.gy = c.y;
      c.R0 = 0;
      c.geo = false;
      fixed.push(c);
    }
  }

  /** Стали видны: каждый встаёт на своё прежнее место, если оно свободно, иначе — в ближайшее к центру группы свободное. */
  private placeRevealed(list: N[]) {
    if (!list.length) return;
    const fresh = new Set(list);
    const occ = this.nodes.filter((n) => n.at > 0 && !fresh.has(n));
    const room = this.pad * 0.9;
    const free = (x: number, y: number, r: number) => {
      for (const o of occ) {
        const lim = r + o.r + room;
        const dx = x - o.x;
        if (dx > lim || dx < -lim) continue;
        const dy = y - o.y;
        if (dy > lim || dy < -lim) continue;
        if (dx * dx + dy * dy < lim * lim) return false;
      }
      return true;
    };
    for (const n of list) {
      const c = this.cmap.get(n.cluster);
      if (!c) continue;
      if (!(n.placed && free(n.x, n.y, n.r))) {
        const step = Math.max(6, n.r * 0.45);
        const ph = hash01(n.id, 4) * Math.PI * 2;
        let spot: { x: number; y: number } | null = null;
        for (let rr = 0; !spot && rr < 4000; rr += step) {
          const m = rr ? Math.ceil((Math.PI * 2 * rr) / Math.max(8, n.r * 0.6)) : 1;
          for (let i = 0; i < m; i++) {
            const a = ph + (i / m) * Math.PI * 2;
            const x = c.x + Math.cos(a) * rr;
            const y = c.y + Math.sin(a) * rr;
            if (free(x, y, n.r)) {
              spot = { x, y };
              break;
            }
          }
        }
        if (spot) {
          n.x = spot.x;
          n.y = spot.y;
        }
      }
      n.vx = 0;
      n.vy = 0;
      n.placed = true;
      occ.push(n);
    }
  }

  /** Радиусы групп по тем пузырям, что видны сейчас, и куда группам ехать, чтобы выросшая не налезла на соседнюю. */
  private sizeClusters() {
    const seen = new Map<string, number>();
    for (const n of this.nodes) if (n.at > 0) seen.set(n.cluster, (seen.get(n.cluster) ?? 0) + Math.pow(n.r + this.pad, 2));
    const soon = performance.now() + 900;
    for (const c of this.clusters) {
      c.R = seen.has(c.key) ? radiusFor(seen.get(c.key)!) : 0;
      // свёрнутая группа держит место, как пузырь своего размера
      c.drop = !c.R && this.folded.has(c.key);
      if (c.drop) c.R = this.dropR(this.nodes.filter((x) => x.cluster === c.key).length || 1) + this.pad;
      c.soft = soon;
    }
    this.spread();
  }

  /**
   * Группы на ленте времени: каждая стремится стоять дома. Расступаются только те, что выросли и налезли бы на соседку,
   * — ровно на сколько выросли. Поэтому в «сейчас» ни одна группа не двигается, а вернувшись к «сейчас», все стоят дома.
   */
  private spread() {
    // капли свёрнутых групп в раздвигании групп не участвуют: они толкаются с пузырями сами, как пузырь
    const act = this.clusters.filter((c) => c.R > 0 && !c.drop);
    const g = new Map(act.map((c) => [c, { x: c.hx, y: c.hy }]));
    for (let it = 0; it < 120; it++) {
      let moved = false;
      for (let i = 0; i < act.length; i++) {
        for (let j = i + 1; j < act.length; j++) {
          const a = act[i];
          const b = act[j];
          const slack = Math.max(0, a.R0 + b.R0 + SPREAD_GAP - Math.hypot(a.hx - b.hx, a.hy - b.hy));
          const min = a.R + b.R + SPREAD_GAP - slack;
          const pa = g.get(a)!;
          const pb = g.get(b)!;
          const dx = pb.x - pa.x;
          const dy = pb.y - pa.y;
          const d = Math.hypot(dx, dy) || 1;
          if (d >= min - 0.5) continue;
          const push = min - d;
          const wa = b.R / (a.R + b.R);
          pa.x -= (dx / d) * push * wa;
          pa.y -= (dy / d) * push * wa;
          pb.x += (dx / d) * push * (1 - wa);
          pb.y += (dy / d) * push * (1 - wa);
          moved = true;
        }
      }
      if (!moved) break;
    }
    for (const c of this.clusters) {
      const p = g.get(c);
      c.gx = p ? p.x : c.hx;
      c.gy = p ? p.y : c.hy;
    }
  }

  /** Группа едет к своей цели вместе со всеми пузырями (и скрытыми) — одним куском, ничего внутри не сдвигается. */
  private slide(c: C, wx: number, wy: number) {
    c.x += wx;
    c.y += wy;
    c.cx += wx;
    c.cy += wy;
    for (const n of this.nodes) {
      if (n.cluster !== c.key || n.fx != null) continue;
      n.x += wx;
      n.y += wy;
    }
  }

  private placeClusters(cs: C[]) {
    if (!cs.length) return;
    // группа, где сейчас никого не видно (лента времени), ставится по полному размеру
    const rad = (c: C) => c.R || c.Rall;
    const sign = this.o.mirror ? -1 : 1;
    if (this.o.layout === 'row') {
      // по датам: недели идут слева направо, от старых к новым — зеркалить время незачем
      let x = 0;
      for (const c of cs) {
        c.x = x + rad(c);
        c.y = (hash01(c.key) - 0.5) * 70;
        x += rad(c) * 2 + 56;
      }
      const mid = (x - 56) / 2;
      for (const c of cs) c.x -= mid;
      return;
    }
    // По эллипсу, затем расталкиваем, чтобы кластеры не налезали. Пробуем несколько «сплющенностей»
    // и берём ту, при которой граф крупнее всего помещается в окно — узкое оно или широкое.
    const { top, bottom, left, right } = this.inset;
    const aw = Math.max(200, this.w - left - right - 44);
    const ah = Math.max(200, this.h - top - bottom - 44);
    const total = cs.reduce((s, c) => s + rad(c), 0);
    const ring = Math.max(120, total / Math.PI) * (cs.length < 3 ? 0.6 : 0.82);
    let best: { x: number; y: number }[] | null = null;
    let bestK = -1;
    for (const f of [0.3, 0.45, 0.65, 0.85, 1, 1.25, 1.6, 2.1, 2.8]) {
      let acc = 0;
      const pts = cs.map((c) => {
        const a = ((acc + rad(c)) / total) * Math.PI * 2 - Math.PI / 2 - 0.5;
        acc += rad(c) * 2;
        return { R: rad(c), x: Math.cos(a) * ring * f * sign, y: (Math.sin(a) * ring) / f };
      });
      for (let it = 0; it < 240; it++) {
        for (let i = 0; i < pts.length; i++) {
          for (let j = i + 1; j < pts.length; j++) {
            const a = pts[i];
            const b = pts[j];
            const dx = b.x - a.x;
            const dy = b.y - a.y;
            const d = Math.hypot(dx, dy) || 1;
            const min = a.R + b.R + 64; // между группами — заметный зазор, чтобы издалека было видно, где какая
            if (d < min) {
              const push = ((min - d) / d) * 0.5;
              a.x -= dx * push * 0.5;
              a.y -= dy * push * 0.5;
              b.x += dx * push * 0.5;
              b.y += dy * push * 0.5;
            }
          }
        }
        for (const p of pts) {
          p.x *= 1 - 0.014 / f;
          p.y *= 1 - 0.014 * f;
        }
      }
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const p of pts) {
        x0 = Math.min(x0, p.x - p.R);
        x1 = Math.max(x1, p.x + p.R);
        y0 = Math.min(y0, p.y - p.R);
        y1 = Math.max(y1, p.y + p.R);
      }
      const k = Math.min(aw / (x1 - x0), ah / (y1 - y0));
      if (k > bestK) {
        bestK = k;
        const mx = (x0 + x1) / 2;
        const my = (y0 + y1) / 2;
        best = pts.map((p) => ({ x: p.x - mx, y: p.y - my }));
      }
    }
    cs.forEach((c, i) => {
      c.x = best![i].x;
      c.y = best![i].y;
    });
    // Группы, которые пользователь поставил сам, стоят на своих местах: круг их не трогает.
    // Новая группа без своего места встаёт по кругу и отодвигается от стоящих, чтобы не лечь на них.
    const fixed = cs.filter((c) => c.pos);
    if (!fixed.length) return;
    // Круг считается вокруг нуля, а места человека — где он их поставил (у него они далеко от нуля). Новая группа вставала
    // на круг у нуля и оказывалась за тысячи точек от остальных. Теперь круг сдвигается туда, где стоят поставленные руками.
    let ox = 0;
    let oy = 0;
    for (const c of fixed) {
      ox += c.pos!.x * sign - c.x;
      oy += c.pos!.y - c.y;
    }
    ox /= fixed.length;
    oy /= fixed.length;
    for (const c of cs) {
      if (c.pos) {
        c.x = c.pos.x * sign;
        c.y = c.pos.y;
      } else {
        c.x += ox;
        c.y += oy;
      }
    }
    for (const c of cs) {
      if (c.pos) continue;
      for (let it = 0; it < 80; it++) {
        let moved = false;
        for (const o of cs) {
          if (o === c || (!o.pos && cs.indexOf(o) > cs.indexOf(c))) continue;
          const dx = c.x - o.x;
          const dy = c.y - o.y;
          const d = Math.hypot(dx, dy) || 1;
          const min = rad(c) + rad(o) + 14;
          if (d >= min) continue;
          c.x += (dx / d) * (min - d);
          c.y += (dy / d) * (min - d);
          moved = true;
        }
        if (!moved) break;
      }
    }
    // Поставленные руками группы растут и худеют: пузыри приходят и уходят на Изнанку. Раньше они только расступались,
    // а сойтись обратно не умели: группы похудели, места остались прежними, и между ними зияли дыры (пузырь graph-gaps).
    // Теперь места человека задают только порядок (кто левее, кто выше), а стоят группы всегда вплотную, с одним зазором.
    const pts = cs.map((c) => ({ x: c.x, y: c.y, r: rad(c) }));
    packGroups(pts, 64); // тот же зазор, что у расстановки по кругу
    cs.forEach((c, i) => {
      c.x = pts[i].x;
      c.y = pts[i].y;
    });
  }

  /* ───────────── группу двигают за название ───────────── */

  /** Группу держат за название: куда её ведёт рука (tx, ty) и где название стоит относительно центра. */
  private held: { key: string; dx: number; dy: number; tx: number; ty: number } | null = null;

  /** Пузыри тянутся к центру своей группы. Центр силы читают на каждом шаге; поменялся состав групп — обновить их список. */
  private retarget() {
    for (const c of this.clusters) this.cmap.set(c.key, c);
  }

  /**
   * Свёрнутая группа — пузырь среди пузырей (решение 282, переделано): у неё радиус в мире графа, как у пузыря,
   * по числу задач внутри. 0 — группа не свёрнута или её пузыри ещё видны.
   */
  foldR(c: C) {
    if (!this.folded.has(c.key) || c.n) return 0;
    let n = 0;
    for (const x of this.nodes) if (x.cluster === c.key) n++;
    return n ? this.dropR(n) : 0;
  }

  /** Тело группы для касаний: свёрнутая — её капля, развёрнутая — круг её пузырей. Одно правило в обе стороны. */
  body(c: C) {
    const r = this.foldR(c);
    return r ? { x: c.x, y: c.y, r } : { x: c.cx, y: c.cy, r: c.cr };
  }

  /**
   * Тело несомой группы там, куда её ведёт рука. Группа догоняет руку не сразу, а «сольются ли» считается на движение
   * мыши: по нынешнему месту остановившаяся рука так и оставалась с прежним, недошедшим зазором.
   */
  heldBody(c: C) {
    const o = this.body(c);
    const h = this.held;
    if (!h || h.key !== c.key) return o;
    return this.foldR(c) ? { x: h.tx, y: h.ty, r: o.r } : { x: h.tx + h.dx, y: h.ty + h.dy, r: o.r };
  }

  /** Радиус капли по числу задач в группе: как пузырь, чуть крупнее с каждой задачей. */
  private dropR(n: number) {
    return Math.min(112, 44 + 8 * Math.sqrt(n));
  }

  /** Свёрнутые группы, которые сейчас стоят каплей: центр и радиус. */
  private foldDrops() {
    const out: { c: C; r: number }[] = [];
    if (!this.folded.size) return out;
    for (const c of this.clusters) {
      const r = this.foldR(c);
      if (r) out.push({ c, r });
    }
    return out;
  }

  /** Сдвинуть группу целиком — центр, название, подсветку и все пузыри — на одно и то же расстояние. */
  private shiftCluster(c: C, wx: number, wy: number) {
    c.x += wx;
    c.y += wy;
    // группу переставил человек — это её новый дом
    c.hx += wx;
    c.hy += wy;
    c.gx += wx;
    c.gy += wy;
    c.cx += wx;
    c.cy += wy;
    for (const n of this.nodes) {
      if (n.cluster !== c.key) continue;
      n.x += wx;
      n.y += wy;
      n.vx = 0;
      n.vy = 0;
    }
  }

  /** Каждый кадр группа догоняет руку на треть оставшегося пути: едет одним куском и мягко, без рывков. */
  private followHand() {
    const h = this.held;
    if (!h) return false;
    const c = this.clusters.find((x) => x.key === h.key);
    if (!c) return false;
    const wx = (h.tx - c.x) * 0.32;
    const wy = (h.ty - c.y) * 0.32;
    if (Math.abs(wx) < 0.05 && Math.abs(wy) < 0.05) return false;
    this.shiftCluster(c, wx, wy);
    return true;
  }

  /**
   * Несомая группа не наезжает на чужие шарики (решение 258): каждый шарик, в который она упёрлась, мягко отходит в
   * сторону — как капли в жидкости. Отпустили или увели — он возвращается к своим сам (сила «загон» тянет его домой).
   */
  private makeRoom() {
    const h = this.held;
    if (!h || this.reduced) return false;
    const hc = this.cmap.get(h.key);
    const hr = hc ? this.foldR(hc) : 0;
    const mine: { x: number; y: number; r: number }[] = hr && hc ? [{ x: hc.x, y: hc.y, r: hr }] : this.nodes.filter((n) => n.cluster === h.key && n.a >= 0.5);
    if (!mine.length) return false;
    let any = false;
    // свёрнутая группа на пути тоже отходит в сторону, как пузырь. Кроме той, к которой тянется слизь: она — цель и ждёт,
    // иначе две капли не заходят друг в друга и не сливаются никогда (пользователь, 01.12.2026: «была слизь, а не соединилось»)
    const wait = this.joinTarget();
    for (const { c, r } of this.foldDrops()) {
      if (c.key === h.key || c.key === wait) continue;
      for (const m of mine) {
        const dx = c.x - m.x;
        const dy = c.y - m.y;
        const d = Math.hypot(dx, dy) || 0.01;
        const min = m.r + r + this.pad * 0.35;
        if (d >= min) continue;
        const push = (min - d) * 0.42;
        this.shiftCluster(c, (dx / d) * push, (dy / d) * push);
        any = true;
      }
    }
    for (const o of this.nodes) {
      if (o.cluster === h.key || o.a < 0.5 || o.fx != null) continue;
      for (const m of mine) {
        const dx = o.x - m.x;
        const dy = o.y - m.y;
        const d = Math.hypot(dx, dy) || 0.01;
        const min = m.r + o.r + this.pad * 0.35;
        if (d >= min) continue;
        const push = (min - d) * 0.42;
        o.x += (dx / d) * push;
        o.y += (dy / d) * push;
        o.vx = 0;
        o.vy = 0;
        any = true;
      }
    }
    // силы должны жить, пока держат: иначе отодвинутые шарики так и останутся стоять, где их толкнули
    if (any && this.sim) this.sim.alpha(Math.max(this.sim.alpha(), 0.06));
    return any;
  }

  /** Группа, к которой сейчас тянется слизь от несомой группы, — цель: она стоит и ждёт, а не отъезжает. */
  private joinTarget() {
    return this.held ? (this.goo.get('join')?.to ?? null) : null;
  }

  /** Группа едет за рукой целиком, вместе со своими пузырями. dx, dy — сдвиг указателя на экране. */
  moveCluster(key: string, dx: number, dy: number) {
    const c = this.clusters.find((x) => x.key === key);
    if (!c) return;
    if (this.held?.key !== key) {
      this.held = { key, dx: c.cx - c.x, dy: c.cy - c.y, tx: c.x, ty: c.y };
      // схватили на ходу (группа ещё ехала к своему месту) — дальше её ведёт только рука
      c.hx = c.gx = c.x;
      c.hy = c.gy = c.y;
    }
    // рука задаёт цель, а группа догоняет её каждый кадр — целиком, вместе с названием и подсветкой
    this.held.tx += dx / this.cam.k;
    this.held.ty += dy / this.cam.k;
    this.request();
  }

  /** Группу отпустили. Легла на соседнюю — отодвигается ровно настолько, чтобы круги не пересекались. */
  dropCluster(key: string) {
    const c = this.clusters.find((x) => x.key === key);
    if (!c) return;
    // отпустили — группа встаёт ровно туда, куда её довела рука
    if (this.held?.key === key) this.shiftCluster(c, this.held.tx - c.x, this.held.ty - c.y);
    // капля свёрнутой группы встаёт, где отпустили, как пузырь: отходит только от тех, в кого упёрлась вплотную
    const fr = this.foldR(c);
    const bodies = fr
      ? [...this.nodes.filter((n) => n.cluster !== key && n.a >= 0.5), ...this.foldDrops().filter((d) => d.c !== c).map((d) => ({ x: d.c.x, y: d.c.y, r: d.r }))]
      : [];
    for (let it = 0; fr && it < 40; it++) {
      let moved = false;
      for (const o of bodies) {
        const dx = c.x - o.x;
        const dy = c.y - o.y;
        const d = Math.hypot(dx, dy) || 1;
        const min = o.r + fr + this.pad * 0.6;
        if (d >= min) continue;
        this.shiftCluster(c, (dx / d) * (min - d), (dy / d) * (min - d));
        moved = true;
      }
      if (!moved) break;
    }
    for (let it = 0; !fr && it < 40; it++) {
      let moved = false;
      for (const o of this.clusters) {
        if (o === c) continue;
        const dx = c.x - o.x;
        const dy = c.y - o.y;
        const d = Math.hypot(dx, dy) || 1;
        const min = c.R + o.R + 14;
        if (d >= min) continue;
        const push = min - d;
        this.shiftCluster(c, (dx / d) * push, (dy / d) * push);
        moved = true;
      }
      if (!moved) break;
    }
    this.held = null;
    this.retarget();
    this.sim?.alpha(Math.max(this.sim.alpha(), 0.12));
    this.request();
  }

  /** Где сейчас стоят группы — чтобы запомнить их места. Зеркало Изнанки в запись не попадает. */
  positions(): Record<string, { x: number; y: number }> {
    const sign = this.o.mirror ? -1 : 1;
    return Object.fromEntries(this.clusters.map((c) => [c.key, { x: Math.round(c.x * sign), y: Math.round(c.y) }]));
  }

  /** Лента времени показала другой момент: одни пузыри проявляются на своих местах, другие гаснут там, где стоят. */
  setHidden(hidden: Set<string>) {
    this.hiddenIds = hidden;
    const shown: N[] = [];
    let changed = false;
    for (const n of this.nodes) {
      const at = hidden.has(n.id) ? 0 : 1;
      if (at === n.at) continue;
      changed = true;
      n.at = at;
      n.fade = true;
      n.delay = 0;
      if (at) shown.push(n);
    }
    if (!changed) return this.request();
    this.placeRevealed(shown);
    this.sizeClusters();
    const alpha = this.sim?.alpha() ?? 0;
    // ушли — соседи чуть подбираются; встали — чуть расступаются. Силы слабые: без разлёта.
    this.buildSim().alpha(Math.max(alpha, shown.length ? 0.08 : 0.04));
    this.request();
  }

  attach(id: string, el: HTMLElement | null) {
    const n = this.byId.get(id);
    if (n) {
      n.el = el;
      n.body = el?.querySelector<HTMLElement>('.bubble-body') ?? null;
      n.cap = el?.querySelector<HTMLElement>('.bubble-caption') ?? null;
      n.fo = undefined;
      n.tf = undefined;
      n.ss = undefined;
      n.shown = false;
      this.request();
    }
  }
  attachCluster(key: string, el: HTMLElement | null) {
    const c = this.clusters.find((x) => x.key === key);
    if (c) c.el = el;
    this.request();
  }

  setHover(id: string | null) {
    if (this.hover === id) return;
    this.hover = id;
    const root = this.o.root;
    root.classList.toggle('has-hover', !!id);
    const nb = id ? this.neighbors.get(id) : null;
    for (const n of this.nodes) n.el?.classList.toggle('hl', !!id && (n.id === id || !!nb?.has(n.id)));
    this.request();
  }

  /* ───────────── камера ───────────── */

  measure() {
    // Размер берём из раскладки, а не из getBoundingClientRect: тот учитывает трансформации,
    // и во время переворота на Изнанку (сцена стоит ребром) возвращал ширину в несколько пикселей.
    const w = this.o.root.clientWidth;
    const h = this.o.root.clientHeight;
    if (!w || !h) return;
    this.w = w;
    this.h = h;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    const c = this.o.canvas;
    const cw = Math.round(this.w * this.dpr);
    const ch = Math.round(this.h * this.dpr);
    if (c.width !== cw || c.height !== ch) {
      c.width = cw;
      c.height = ch;
    }
    this.request();
  }

  toScreen(x: number, y: number) {
    return { x: (x - this.cam.x) * this.cam.k + this.w / 2, y: (y - this.cam.y) * this.cam.k + this.h / 2 };
  }
  private toWorldT(px: number, py: number) {
    return { x: (px - this.w / 2) / this.target.k + this.target.x, y: (py - this.h / 2) / this.target.k + this.target.y };
  }
  toWorld(px: number, py: number) {
    return { x: (px - this.w / 2) / this.cam.k + this.cam.x, y: (py - this.h / 2) / this.cam.k + this.cam.y };
  }

  private bounds(list: { x: number; y: number; r: number }[]) {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const n of list) {
      x0 = Math.min(x0, n.x - n.r);
      y0 = Math.min(y0, n.y - n.r);
      x1 = Math.max(x1, n.x + n.r);
      y1 = Math.max(y1, n.y + n.r);
    }
    return { x0, y0, x1, y1 };
  }

  private frameTo(b: { x0: number; y0: number; x1: number; y1: number }, animated: boolean, kMin = 0.1, kMax = 1.05, margin = 22) {
    if (!isFinite(b.x0) || !this.w) return;
    const { top, bottom, left, right } = this.inset;
    const aw = Math.max(120, this.w - left - right - margin * 2);
    const ah = Math.max(120, this.h - top - bottom - margin * 2);
    const k = clamp(Math.min(aw / (b.x1 - b.x0), ah / (b.y1 - b.y0)), kMin, kMax);
    const x = (b.x0 + b.x1) / 2 + (right - left) / 2 / k;
    const y = (b.y0 + b.y1) / 2 + (bottom - top) / 2 / k;
    this.go(x, y, k, animated);
  }

  /** Дальше этого граф не отдаляется: весь граф помещается в окно, и ещё немного воздуха вокруг.
      Раньше нижний предел был один на всех, и маленький граф можно было увести в кучку подписей посреди пустого экрана. */
  kFloor() {
    const live: { x: number; y: number; r: number }[] = this.nodes.filter((n) => n.at > 0);
    // капли свёрнутых групп — такие же тела, как пузыри: общий вид держит их в окне
    for (const { c, r } of this.foldDrops()) live.push({ x: c.x, y: c.y, r });
    const b = this.bounds(live.length ? live : this.nodes);
    if (!isFinite(b.x0) || !this.w) return K_MIN;
    const { top, bottom, left, right } = this.inset;
    const aw = Math.max(120, this.w - left - right - 44);
    const ah = Math.max(120, this.h - top - bottom - 44);
    const fit = Math.min(aw / Math.max(1, b.x1 - b.x0), ah / Math.max(1, b.y1 - b.y0));
    // но вид «одни группы» должен оставаться досягаемым и у маленького графа
    return Math.max(0.04, Math.min(Math.min(fit, 1.05) * 0.7, LEVEL_0 * 0.9));
  }

  go(x: number, y: number, k: number, animated = true) {
    this.target = { x, y, k };
    this.vel = { x: 0, y: 0 };
    this.coasting = false;
    if (!animated || this.reduced) this.cam = { ...this.target };
    else this.rate = 7.5;
    this.request();
  }

  /** Вписать видимые пузыри — там, где они встанут, когда группы доедут до своих мест. rate — мягче обычного. */
  fit(animated = true, rate?: number) {
    const live = this.nodes.filter((n) => n.at > 0);
    const at = (live.length ? live : this.nodes).map((n) => {
      const c = this.cmap.get(n.cluster);
      return { x: n.x + (c ? c.gx - c.x : 0), y: n.y + (c ? c.gy - c.y : 0), r: n.r };
    });
    for (const { c, r } of this.foldDrops()) at.push({ x: c.gx, y: c.gy, r });
    this.frameTo(this.bounds(at), animated);
    if (rate && animated && !this.reduced) this.rate = rate;
  }

  /** Все пузыри сейчас в окне (с полями под панели)? По этому граф понимает, что человек смотрел общий вид. */
  seesAll() {
    const { top, bottom, left, right } = this.inset;
    const live: { x: number; y: number }[] = this.nodes.filter((n) => n.at > 0);
    for (const { c } of this.foldDrops()) live.push(c);
    if (!live.length) return true;
    return live.every((n) => {
      const p = this.toScreen(n.x, n.y);
      return p.x >= left - 24 && p.x <= this.w - right + 24 && p.y >= top - 24 && p.y <= this.h - bottom + 24;
    });
  }

  flyToCluster(key: string) {
    const ns = this.nodes.filter((n) => n.cluster === key);
    if (ns.length) this.frameTo(this.bounds(ns), true, 0.5, 1.35, 60);
  }

  /** Поставить пузырь в центр, не меняя масштаб: так граф встречает пользователя после закрытия отчёта. */
  centerOn(id: string) {
    const n = this.byId.get(id);
    if (n) this.go(n.x, n.y, this.target.k);
  }

  flyToBubble(id: string, k = 1.55) {
    const n = this.byId.get(id);
    if (n) this.go(n.x, n.y + 18 / k, Math.max(this.target.k, k));
  }

  nearestCluster(px: number, py: number, skip?: string) {
    const w = this.toWorld(px, py);
    let best: C | null = null;
    let bd = Infinity;
    for (const c of this.clusters) {
      if (c.key === skip) continue;
      const o = this.body(c);
      const d = Math.hypot(o.x - w.x, o.y - w.y) - o.r;
      if (d < bd) {
        bd = d;
        best = c;
      }
    }
    return best;
  }

  /** Группа под точкой экрана (с небольшим запасом вокруг её круга) — или ничего. На отдалении по ней приближают одним нажатием. */
  clusterAt(px: number, py: number, slack = 26, skip?: string) {
    const c = this.nearestCluster(px, py, skip);
    if (!c) return null;
    const w = this.toWorld(px, py);
    const o = this.body(c);
    return Math.hypot(o.x - w.x, o.y - w.y) - o.r <= slack / Math.max(this.target.k, 0.05) ? c : null;
  }

  /** Щипок / колесо: масштаб вокруг точки под курсором, с резинкой на границах. */
  zoomAt(px: number, py: number, factor: number, gesture = true) {
    const before = this.toWorldT(px, py);
    const floor = this.kFloor();
    const lo = gesture ? floor * 0.8 : floor;
    const hi = gesture ? K_MAX * 1.18 : K_MAX;
    let k = this.target.k * factor;
    // чем дальше за границу, тем туже
    if (k < floor) k = lerpResist(this.target.k, k, floor, lo);
    if (k > K_MAX) k = lerpResist(this.target.k, k, K_MAX, hi);
    this.target.k = clamp(k, lo, hi);
    this.target.x = before.x - (px - this.w / 2) / this.target.k;
    this.target.y = before.y - (py - this.h / 2) / this.target.k;
    this.rate = gesture ? 26 : 9;
    this.coasting = false;
    if (gesture) {
      clearTimeout(this.gestureTimer);
      this.gestureTimer = window.setTimeout(() => this.settle(px, py), 150);
    }
    this.request();
  }

  private settle(px: number, py: number) {
    const k = clamp(this.target.k, this.kFloor(), K_MAX);
    if (k === this.target.k) return;
    const before = this.toWorldT(px, py);
    this.target.k = k;
    this.target.x = before.x - (px - this.w / 2) / k;
    this.target.y = before.y - (py - this.h / 2) / k;
    this.rate = 8;
    this.request();
  }

  panBy(dx: number, dy: number, direct = true) {
    this.target.x -= dx / this.target.k;
    this.target.y -= dy / this.target.k;
    if (direct) {
      this.rate = 30;
      this.coasting = false;
    }
    this.request();
  }

  /** Отпустили перетаскивание фона — граф ещё немного катится по инерции. */
  fling(vx: number, vy: number) {
    if (this.reduced) return;
    if (Math.hypot(vx, vy) < 60) return;
    this.vel = { x: vx, y: vy };
    this.coasting = true;
    this.request();
  }

  /* ───────────── перетаскивание пузыря ───────────── */

  /** Пузырь, который сейчас тащат: он не растягивает свою группу. */
  dragId: string | null = null;
  grab(id: string) {
    const n = this.byId.get(id);
    if (!n) return;
    this.dragId = id;
    // вынутый пузырь не сдвигает свою группу: центр, название и край стоят, где были (если он в группе не один)
    const c = this.clusters.find((x) => x.key === n.cluster);
    this.pin = c && this.nodes.some((m) => m.cluster === c.key && m.id !== id) ? { key: c.key, cx: c.cx, cy: c.cy, cr: c.cr } : null;
    n.fx = n.x;
    n.fy = n.y;
    this.sim?.alphaTarget(0.22);
    this.request();
  }
  drag(id: string, px: number, py: number) {
    const n = this.byId.get(id);
    if (!n) return;
    const w = this.toWorld(px, py);
    n.fx = w.x;
    n.fy = w.y;
    if (this.sim && this.sim.alpha() < 0.2) this.sim.alpha(0.3);
    this.request();
  }
  release(id: string) {
    this.dragId = null;
    this.unpin();
    const n = this.byId.get(id);
    if (n) {
      n.fx = null;
      n.fy = null;
    }
    this.sim?.alphaTarget(0);
    this.sim?.alpha(Math.max(this.sim.alpha(), 0.35));
    this.request();
  }
  /** Группа отпущена: её центр и край плавно догоняют новое положение. */
  private unpin() {
    if (!this.pin) return;
    const c = this.clusters.find((x) => x.key === this.pin!.key);
    if (c) c.soft = performance.now() + 700;
    this.pin = null;
  }

  /* ───────────── жидкие мостики и перетекание цвета ───────────── */

  /** Поставить, сдвинуть или убрать мостик. Геометрию движок берёт сам на каждом кадре — из живых мест группы и пузыря. */
  setGoo(id: string, g: Goo | null) {
    const prev = this.goo.get(id);
    if (g) this.goo.set(id, prev && prev.from === g.from && prev.node === g.node && prev.to === g.to ? Object.assign(prev, g) : { ...g });
    else {
      // группу отпустили на другую — слизь между пузырями не обрывается, её подхватывает слияние
      if (prev?.links) this.lastLinks = prev;
      this.goo.delete(id);
    }
    this.request();
  }
  /** Все шейки, которые сейчас видны: имя → толщина посередине (для проверок). */
  gooState() {
    return Object.fromEntries([...this.goo].filter(([, g]) => (g.hw ?? 0) > 0.3).map(([k, g]) => [k, +(g.hw ?? 0).toFixed(1)]));
  }
  private anchorOf(g: GooLive, n: N) {
    const a = g.anchor ? this.byId.get(g.anchor) : null;
    if (a && a.cluster === g.from && a.id !== n.id) return a;
    const m = this.nearestIn(g.from, n);
    g.anchor = m?.id;
    return m;
  }

  /** Шейка дотянулась до точки и порвалась: обе половинки втягиваются в свои пузыри, в месте разрыва — две маленькие капли.
      Возвращает пузырь группы, от которого рвалась шейка, — он тоже чуть вздрагивает. */
  snap(gooId: string) {
    const g = this.goo.get(gooId);
    const n = g?.node ? this.byId.get(g.node) : null;
    const m = g && n ? this.anchorOf(g, n) : null;
    if (!g || !n || !m || this.reduced) return m?.id ?? null;
    const dx = n.x - m.x;
    const dy = n.y - m.y;
    const d = Math.hypot(dx, dy) || 1;
    const ux = dx / d;
    const uy = dy / d;
    const gap = Math.max(4, d - m.r - n.r);
    const r = Math.min(n.r, m.r) * 0.16;
    const now = performance.now();
    this.drips.push({ at: m.id, ux, uy, len: gap / 2, r, t0: now });
    this.drips.push({ at: n.id, ux: -ux, uy: -uy, len: gap / 2, r, t0: now });
    const mx = m.x + ux * (m.r + gap / 2);
    const my = m.y + uy * (m.r + gap / 2);
    const hue = m.th ?? m.hue;
    for (const sgn of [1, -1]) this.drops.push({ x: mx, y: my, vx: -uy * sgn * 22 + ux * sgn * 6, vy: ux * sgn * 22 + uy * sgn * 6, r: Math.max(1.6, r * 0.55), hue, t0: now });
    this.request();
    return m.id;
  }

  /** Зазоры на экране от пузыря до каждого пузыря группы (кроме него самого), от ближнего к дальнему, и меньший из радиусов. */
  gapsTo(key: string, id: string) {
    const n = this.byId.get(id);
    if (!n) return [];
    const s = sizeScale(this.cam.k);
    const out: { id: string; gap: number; r: number }[] = [];
    for (const m of this.nodes) {
      if (m.cluster !== key || m.id === id || m.a < 0.5) continue;
      out.push({ id: m.id, gap: Math.hypot(n.x - m.x, n.y - m.y) * this.cam.k - (n.r + m.r) * s, r: Math.min(n.r, m.r) * s });
    }
    return out.sort((a, b) => a.gap - b.gap);
  }

  /** Ближайший к пузырю n пузырь группы (кроме него самого). */
  private nearestIn(key: string, n: { x: number; y: number; id?: string }) {
    let best: N | null = null;
    let bd = Infinity;
    for (const m of this.nodes) {
      if (m.cluster !== key || m.id === n.id || m.a < 0.5) continue;
      const d = Math.hypot(m.x - n.x, m.y - n.y) - m.r;
      if (d < bd) {
        bd = d;
        best = m;
      }
    }
    return best;
  }

  /** Свой оттенок пузыря сменился (цвет по статусу: задача стала готовой или ждёт ответа). Раскладку не трогаем — только краску. */
  setHue(id: string, hue: number) {
    const n = this.byId.get(id);
    if (!n || n.hue === hue) return;
    n.hue = hue;
    if (n.th == null) n.el?.style.setProperty('--h', String(hue));
  }
  /** Пузырь плавно меняет цвет на этот оттенок; null — возвращается к своему. */
  tintNode(id: string, hue: number | null, chroma = 1) {
    const n = this.byId.get(id);
    if (!n || (hue == null && n.th == null && n.cc == null)) return;
    n.tw = hue ?? n.hue;
    if (n.th == null) n.th = n.hue;
    n.cw = hue == null ? 1 : chroma;
    if (n.cc == null) n.cc = 1;
    this.request();
  }
  /** То же для группы: её название и световое поле. */
  tintCluster(key: string, hue: number | null) {
    const c = this.clusters.find((x) => x.key === key);
    if (!c || (hue == null && c.th == null)) return;
    c.tw = hue ?? c.hue;
    if (c.th == null) c.th = c.hue;
    this.request();
  }

  /** Пузырь отпустили над чужой группой: он сразу считается её и мягко втягивается внутрь, не дожидаясь ответа сервера. */
  moveNode(id: string, key: string) {
    const n = this.byId.get(id);
    if (!n || !this.clusters.some((c) => c.key === key)) return;
    n.cluster = key;
    const soon = performance.now() + 900;
    for (const c of this.clusters) c.soft = soon;
    this.retarget();
    this.sim?.alpha(Math.max(this.sim.alpha(), 0.45));
    this.request();
  }

  /**
   * Группу бросили на другую (решение 256): группы остаются сцеплены слизью, а пузыри перетекают по одному, ближний — первым.
   * Каждый тянется к соседу в новой группе своей шейкой — так же, как одиночный пузырь, когда его кладут в группу; шейка
   * толстеет, пока он подплывает, и тает, когда он улёгся. Последний влился — по краю группы расходится волна.
   */
  mergeCluster(from: string, into: string) {
    const B = this.clusters.find((c) => c.key === into);
    if (!B) return;
    if (this.held?.key === from) this.held = null;
    const theirs = this.nodes.filter((n) => n.cluster === into);
    const near = (n: N) => Math.min(Infinity, ...theirs.map((m) => Math.hypot(n.x - m.x, n.y - m.y) - m.r - n.r));
    const ns = this.nodes.filter((n) => n.cluster === from).sort((a, b) => near(a) - near(b));
    const settle = () => {
      const soon = performance.now() + 900;
      for (const c of this.clusters) c.soft = soon;
      this.retarget();
      this.sim?.alpha(Math.max(this.sim.alpha(), 0.6));
      this.request();
    };
    // в свёрнутую группу пузыри не раскладываются, а втекают в её каплю: гаснут и стекаются в её центр (капля растёт)
    const intoDrop = this.folded.has(into);
    const sink = (n: N) => {
      n.cluster = into;
      if (!intoDrop) return;
      // свой набор, а не правка общего: этот набор — тот же объект, что у интерфейса
      this.hiddenIds = new Set(this.hiddenIds).add(n.id);
      if (n.at > 0) {
        n.at = 0;
        n.fade = true;
        n.delay = 0;
      }
    };
    if (this.reduced || !ns.length) {
      for (const n of ns) sink(n);
      if (intoDrop) this.sizeClusters();
      settle();
      return;
    }
    const keep = this.lastLinks?.from === from && this.lastLinks.to === into ? this.lastLinks.links : undefined;
    this.lastLinks = null;
    this.goo.set(`merge:${from}`, { from, to: into, grow: 1, links: keep } as GooLive);
    // по принявшей группе от места встречи бежит волна: шарики по очереди чуть вздрагивают — капля влилась в каплю
    const ox = ns.reduce((v, n) => v + n.x, 0) / ns.length;
    const oy = ns.reduce((v, n) => v + n.y, 0) / ns.length;
    for (const n of theirs) {
      const d = Math.hypot(n.x - ox, n.y - oy);
      n.body?.animate([{ scale: '1' }, { scale: '1.06' }, { scale: '0.985' }, { scale: '1' }], { duration: 560, delay: 120 + d * 1.3, easing: 'cubic-bezier(.3,.7,.4,1)' });
    }
    const gap = clamp(Math.round(420 / ns.length), 55, 120);
    ns.forEach((n, i) =>
      setTimeout(() => {
        if (!this.byId.has(n.id) || n.cluster !== from) return;
        const m = intoDrop ? null : this.nearestIn(into, n);
        sink(n);
        const key = `flow:${n.id}`;
        if (m) this.goo.set(key, { from: into, node: n.id, anchor: m.id, grow: 1 });
        if (intoDrop) this.sizeClusters();
        settle();
        // улёгся — шейка тает; сразу не убираем, иначе мигнёт
        setTimeout(() => {
          const g = this.goo.get(key);
          if (g) g.grow = 0;
          this.request();
        }, 900);
        setTimeout(() => this.goo.delete(key), 1250);
        if (i === ns.length - 1)
          setTimeout(() => {
            this.goo.delete(`merge:${from}`);
            this.request();
          }, 260);
      }, i * gap),
    );
  }

  /** Место для новой группы из одного пузыря — там, где его отпустили, но не поверх соседних групп. */
  spotFor(id: string) {
    const n = this.byId.get(id);
    if (!n) return null;
    const R = (n.r + this.pad) * 1.12 + 18;
    let x = n.x;
    let y = n.y;
    for (let it = 0; it < 60; it++) {
      let moved = false;
      for (const o of this.clusters) {
        if (!o.n) continue;
        const dx = x - o.x;
        const dy = y - o.y;
        const d = Math.hypot(dx, dy) || 1;
        const min = R + o.R + 14;
        if (d >= min) continue;
        x += (dx / d) * (min - d);
        y += (dy / d) * (min - d);
        moved = true;
      }
      if (!moved) break;
    }
    return { x: Math.round(x * (this.o.mirror ? -1 : 1)), y: Math.round(y) };
  }

  reheat(alpha = 0.5) {
    this.sim?.alpha(alpha);
    this.request();
  }

  setPad(pad: number) {
    if (pad === this.pad) return;
    this.pad = pad;
  }

  /* ───────────── кадр ───────────── */

  request() {
    if (this.dead) return;
    // Попросили кадр, пока идёт кадр (подписчики, слизь, перелив цвета): раньше заводился второй цикл, и при слиянии
    // групп и его отмене их набиралось до семи — граф считал и рисовал всё в несколько раз чаще и дико тормозил.
    if (this.inFrame) {
      this.again = true;
      return;
    }
    if (this.raf) return;
    this.last = 0;
    this.raf = requestAnimationFrame(this.frame);
  }

  private frame = (now: number) => {
    this.raf = 0;
    if (this.dead) return;
    this.inFrame = true;
    try {
      this.frameBody(now);
    } finally {
      this.inFrame = false;
    }
    if ((this.moving || this.again) && !this.dead && !this.raf) this.raf = requestAnimationFrame(this.frame);
    this.again = false;
  };
  private moving = false;
  private frameBody(now: number) {
    const dt = this.last ? Math.min(0.05, (now - this.last) / 1000) : 1 / 60;
    this.last = now;
    this.dtLast = dt;
    let moving = false;

    // камера
    if (this.coasting) {
      this.target.x -= (this.vel.x * dt) / this.target.k;
      this.target.y -= (this.vel.y * dt) / this.target.k;
      const decay = Math.exp(-dt * 4.2);
      this.vel.x *= decay;
      this.vel.y *= decay;
      if (Math.hypot(this.vel.x, this.vel.y) < 8) this.coasting = false;
      else moving = true;
    }
    const t = 1 - Math.exp(-dt * this.rate);
    const dk = Math.log(this.target.k / this.cam.k);
    const dx = this.target.x - this.cam.x;
    const dy = this.target.y - this.cam.y;
    if (Math.abs(dk) > 0.0008 || Math.abs(dx) * this.cam.k > 0.2 || Math.abs(dy) * this.cam.k > 0.2) {
      this.cam.k *= Math.exp(dk * t);
      this.cam.x += dx * t;
      this.cam.y += dy * t;
      moving = true;
    } else {
      this.cam = { ...this.target };
    }

    // группу держат за название — она догоняет руку, а шарики других групп расступаются перед ней, как жидкость
    if (this.followHand()) moving = true;
    if (this.makeRoom()) moving = true;
    // свёрнутая группа (решение 282): её пузыри, пока гаснут, стекаются в каплю — в центр группы
    if (this.folded.size) {
      for (const n of this.nodes) {
        if (n.at > 0 || !this.folded.has(n.cluster)) continue;
        const c = this.cmap.get(n.cluster);
        if (!c) continue;
        const dx = c.x - n.x;
        const dy = c.y - n.y;
        if (Math.abs(dx) + Math.abs(dy) < 0.5) continue;
        n.x += dx * 0.16;
        n.y += dy * 0.16;
        moving = true;
      }
    }
    // на ленте времени группы мягко расступаются и возвращаются домой — вместе со своими пузырями
    const fg = this.reduced ? 1 : 1 - Math.exp(-dt * 5);
    for (const c of this.clusters) {
      if (this.held?.key === c.key) continue;
      const gx = c.gx - c.x;
      const gy = c.gy - c.y;
      if (Math.abs(gx) + Math.abs(gy) < 0.05) continue;
      const done = Math.abs(gx) + Math.abs(gy) < 0.4;
      this.slide(c, done ? gx : gx * fg, done ? gy : gy * fg);
      moving = true;
    }

    // силы
    const sim = this.sim;
    if (sim && sim.alpha() > sim.alphaMin()) {
      sim.tick();
      moving = true;
    }

    // появление
    for (const n of this.nodes) {
      if (n.delay > 0) {
        n.delay -= dt * 1000;
        moving = true;
        continue;
      }
      const d = n.at - n.a;
      if (Math.abs(d) > 0.002 || Math.abs(n.av) > 0.01) {
        if (this.reduced) {
          n.a = n.at;
          n.av = 0;
        } else if (n.fade) {
          // проявление на ленте: без перелёта за единицу, около полусекунды
          n.av += (d * 110 - n.av * 21) * dt;
          n.a = clamp(n.a + n.av * dt, 0, 1);
        } else {
          n.av += (d * 190 - n.av * 21) * dt;
          n.a += n.av * dt;
          if (n.a < 0) {
            n.a = 0;
            n.av = 0;
          }
        }
        moving = true;
      } else n.a = n.at;
    }

    // цвет перетекает к нужному оттенку коротким путём
    // за ~0,3 с: быстро, но видно, что цвет перетекает
    const f = this.reduced ? 1 : 1 - Math.exp(-dt * 9);
    const ease = (o: { th?: number; tw?: number }, base: number) => {
      if (o.tw == null) return false;
      const cur = o.th ?? base;
      const next = hueMix(cur, o.tw, f);
      if (Math.abs(hueDelta(next, o.tw)) < 0.4) {
        o.th = o.tw;
        if (Math.abs(hueDelta(o.tw, base)) < 0.01) {
          o.th = undefined;
          o.tw = undefined;
        }
        return true;
      }
      o.th = next;
      return true;
    };
    for (const n of this.nodes) {
      if (ease(n, n.hue)) moving = true;
      if (n.cw != null) {
        const cur = n.cc ?? 1;
        n.cc = cur + (n.cw - cur) * f;
        if (Math.abs(n.cc - n.cw) < 0.005) {
          n.cc = n.cw;
          if (n.cw === 1) n.cc = n.cw = undefined;
        }
        moving = true;
      }
    }
    for (const c of this.clusters) {
      if (ease(c, c.hue)) moving = true;
      const want = c.n ? 1 : 0;
      if (c.ga !== want) {
        c.ga = this.reduced ? want : c.ga + (want - c.ga) * (1 - Math.exp(-dt * 7));
        if (Math.abs(c.ga - want) < 0.01) c.ga = want;
        moving = true;
      }
    }
    if (this.ghosts.length) {
      for (const g of this.ghosts) g.ga *= Math.exp(-dt * 7);
      this.ghosts = this.ghosts.filter((g) => g.ga > 0.02);
      moving = true;
    }
    if (this.drips.length || this.drops.length) {
      this.drips = this.drips.filter((d) => now - d.t0 < 420);
      this.drops = this.drops.filter((d) => now - d.t0 < 520);
      for (const d of this.drops) {
        d.x += (d.vx * dt) / Math.max(this.cam.k, 0.2);
        d.y += (d.vy * dt) / Math.max(this.cam.k, 0.2);
        d.vx *= Math.exp(-dt * 5);
        d.vy *= Math.exp(-dt * 5);
      }
      moving = true;
    }
    if (this.goo.size) moving = true;

    if (this.updateClusterGeometry(dt)) moving = true;
    this.render();
    this.moving = moving;
  }

  private updateClusterGeometry(dt = 0) {
    let easing = false;
    const now = performance.now();
    for (const c of this.clusters) {
      let sx = 0;
      let sy = 0;
      let sw = 0;
      // пузырь, который тащат, группу не растягивает: так видно, что он от неё отрывается (если он в ней не один)
      let apart = true; // тащимый пузырь не в счёт; если он в группе один — в счёт
      for (let pass = 0; pass < 2 && !sw; pass++) {
        apart = pass === 0;
        for (const n of this.nodes) {
          if (n.cluster !== c.key || n.at === 0 || (apart && n.id === this.dragId)) continue;
          const w = n.r * n.r;
          sx += n.x * w;
          sy += n.y * w;
          sw += w;
        }
      }
      c.n = sw;
      if (!sw) continue;
      let tx = sx / sw;
      let ty = sy / sw;
      // группу держат за название — название стоит на своём месте у группы, а не прыгает за центром пузырей
      if (this.held?.key === c.key) {
        tx = c.x + this.held.dx;
        ty = c.y + this.held.dy;
      }
      let r = 0;
      for (const n of this.nodes) {
        if (n.cluster !== c.key || n.at === 0 || (apart && n.id === this.dragId)) continue;
        r = Math.max(r, Math.hypot(n.x - tx, n.y - ty) + n.r);
      }
      // из группы вынули пузырь — она стоит, как стояла: название не дёргается и не отлипает
      if (this.pin?.key === c.key) {
        tx = this.pin.cx;
        ty = this.pin.cy;
        r = Math.max(r, this.pin.cr);
      }
      const soft = c.geo && (c.soft ?? 0) > now && this.held?.key !== c.key && !this.reduced;
      if (soft) {
        const f = 1 - Math.exp(-(dt || 1 / 60) * 9);
        c.cx += (tx - c.cx) * f;
        c.cy += (ty - c.cy) * f;
        c.cr += (r - c.cr) * f;
        if (Math.abs(tx - c.cx) + Math.abs(ty - c.cy) + Math.abs(r - c.cr) > 0.3) easing = true;
      } else {
        c.cx = tx;
        c.cy = ty;
        c.cr = r;
      }
      c.geo = true;
    }
    return easing;
  }

  private render() {
    const { w, h } = this;
    const k = this.cam.k;
    const s = sizeScale(k);
    const root = this.o.root;

    const sQ = Math.round(s * 50) / 50;
    const level = levelOf(k);
    if (level !== this.level || !this.started) {
      this.level = level;
      root.dataset.level = String(level);
    }
    this.o.onLevel(level, k);

    const cx = w / 2 - this.cam.x * k;
    const cy = h / 2 - this.cam.y * k;

    // Пузыри стоят в общем слое, и слой сам едет за камерой: при сдвиге поля меняется одна запись, а не сотни
    // (каждая запись в пузырь — пересчёт его стиля; на Изнанке с четырьмя сотнями пузырей поле двигалось рывками).
    // Вдали (уровень 0) надписей и значков нет, пузырь — просто стеклянный шар, и его размер растёт ровно с масштабом:
    // там пузыри застывают в размере уровня 0, а приближает и отдаляет их масштаб всего слоя. Вблизи — как раньше:
    // размер (--s) пишется в сам пузырь, и только в видимый — скрытые за краем не пересчитываются.
    const far = level === 0;
    const sNode = far ? Math.round(sizeScale(LEVEL_0) * 50) / 50 : sQ;
    const z = far ? s / sNode : 1;
    const layer = (this.layer ??= root.querySelector<HTMLElement>('.graph-nodes'));
    const ltf = `translate3d(${cx.toFixed(2)}px,${cy.toFixed(2)}px,0)${z !== 1 ? ` scale(${z.toFixed(4)})` : ''}`;
    if (layer && ltf !== this.layerTf) {
      layer.style.transform = ltf;
      this.layerTf = ltf;
    }
    let seen = 0;

    for (const n of this.nodes) {
      const el = n.el;
      if (!el) continue;
      // цвет перетекает: оттенок пишется прямо в пузырь, без React
      if (n.th != null) {
        if (n.hs == null || Math.abs(n.th - n.hs) >= 0.4) {
          el.style.setProperty('--h', n.th.toFixed(1));
          n.hs = n.th;
        }
      } else if (n.hs != null) {
        el.style.setProperty('--h', String(n.hue));
        n.hs = undefined;
      }
      if (n.cc != null && n.cc < 0.995) {
        if (n.cs == null || Math.abs(n.cc - n.cs) >= 0.01) {
          el.style.setProperty('--cm', (this.cm * n.cc).toFixed(3));
          n.cs = n.cc;
        }
      } else if (n.cs != null) {
        el.style.removeProperty('--cm');
        n.cs = undefined;
      }
      const x = n.x * k + cx;
      const y = n.y * k + cy;
      const rr = n.r * s + 60;
      const on = n.a > 0.004 && x > -rr && x < w + rr && y > -rr - 60 && y < h + rr + 90;
      if (on !== n.shown) {
        n.shown = on;
        el.style.visibility = on ? 'visible' : 'hidden';
      }
      if (!on) continue;
      seen++;
      if (n.ss !== sNode) {
        el.style.setProperty('--s', String(sNode));
        n.ss = sNode;
      }
      // место в слое: слой уже сдвинут на (cx, cy) и, вдали, умножен на z
      const tf = `translate3d(${((n.x * k) / z).toFixed(1)}px,${((n.y * k) / z).toFixed(1)}px,0) translate(-50%,-50%) scale(${vis(n).toFixed(3)})`;
      if (tf !== n.tf) {
        el.style.transform = tf;
        n.tf = tf;
      }
      if (n.fade || n.fo) {
        // проступает прозрачностью: тело пузыря и подпись под ним (сам пузырь держит прозрачность «приглушён» и «под курсором»)
        const settled = n.a >= 0.999 && n.at === 1;
        const fo = settled ? '' : (n.a * n.a * (3 - 2 * n.a)).toFixed(3);
        if (fo !== n.fo) {
          if (n.body) n.body.style.opacity = fo;
          if (n.cap) n.cap.style.filter = fo ? `opacity(${fo})` : '';
          n.fo = fo || undefined;
        }
        if (settled) n.fade = false;
      }
    }
    // Много пузырей на экране сразу — стекло перестаёт размывать фон под собой (data-crowd в graph.css): размытие
    // считается заново на каждом кадре за каждый пузырь, и на отдалённой Изнанке кадр шёл по 50–90 мс. Пузыри тогда
    // мелкие, и разницы не видно; вблизи их меньше — стекло снова живое. Запас между порогами — чтобы не мигало.
    const crowd = seen > 56 || (this.crowd && seen > 40);
    if (crowd !== this.crowd) {
      this.crowd = crowd;
      if (crowd) root.dataset.crowd = '1';
      else delete root.dataset.crowd;
    }

    // подписи кластеров: вдали — в центре кластера, вблизи — над ним
    const f = smooth(LEVEL_0 - 0.06, LEVEL_0, k);
    for (const c of this.clusters) {
      if (!c.el) continue;
      if (c.th != null) {
        if (c.hs == null || Math.abs(c.th - c.hs) >= 0.4) {
          c.el.style.setProperty('--h', c.th.toFixed(1));
          c.hs = c.th;
        }
      } else if (c.hs != null) {
        c.el.style.setProperty('--h', String(c.hue));
        c.hs = undefined;
      }
      // свёрнутая группа (решение 271): пузырей не видно, а плашка с названием стоит на месте группы
      if (!c.n && !this.folded.has(c.key)) {
        c.el.style.opacity = '0';
        continue;
      }
      c.el.style.opacity = '';
      // свёрнутая: у пустой группы нет живого круга — плашка встаёт в её дом (место группы на графе)
      const fr = this.foldR(c);
      const fold = fr > 0;
      // капля — шар в мире графа, как пузырь: растёт и мельчает с приближением; название стоит над ней, как у групп
      const fy = fr * k + 20;
      const x = (fold ? c.x : c.cx) * k + cx;
      const y = (fold ? c.y : c.cy) * k + cy - (fold ? fy : f * (c.cr * k + 20));
      c.el.style.transform = `translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,0) translate(-50%,-50%)`;
      if (fold) {
        const fd = `${(2 * fr * k).toFixed(1)}px`;
        if (c.el.style.getPropertyValue('--fd') !== fd) {
          c.el.style.setProperty('--fd', fd);
          c.el.style.setProperty('--fy', `${fy.toFixed(1)}px`);
        }
      }
      // вдали подпись соразмерна кластеру, чтобы соседние не налезали друг на друга
      const ls = level === 0 ? clamp(((fold ? fr : c.cr) * k) / 88, 0.7, 1.05) : 1;
      if (ls !== c.ls) {
        c.ls = ls;
        c.el.style.setProperty('--ls', ls.toFixed(2));
      }
    }

    // вдали пузыри растут ровно с масштабом (без ступенек --s) — линии на холсте упираются в их настоящий край
    this.draw(k, far ? s : sQ, cx, cy, 1 - f);
  }

  /** Шейки, их остатки и капли. Только кривые и одна заливка на шейку — ничего тяжёлого на кадр. */
  private drawGoo(k: number, s: number, cx: number, cy: number, dt: number) {
    const ctx = this.ctx;
    const dark = this.dark;
    const paint = (x1: number, y1: number, h1: number, x2: number, y2: number, h2: number, a: number) => {
      const g = ctx.createLinearGradient(x1, y1, x2, y2);
      if (dark) {
        g.addColorStop(0, this.color(0.62, 0.15, h1, 0.62 * a));
        g.addColorStop(1, this.color(0.62, 0.15, h2, 0.62 * a));
      } else {
        g.addColorStop(0, this.color(0.82, 0.14, h1, 0.86 * a));
        g.addColorStop(1, this.color(0.82, 0.14, h2, 0.86 * a));
      }
      ctx.fillStyle = g;
      ctx.fill();
    };
    const R = (n: N) => n.r * s;
    const f = this.reduced ? 1 : 1 - Math.exp(-dt * 22);
    // толщина нитки — пружиной с недодемпфированием: прилипла — вздулась и осела («бульк»), отпустили — сжалась без скачка
    const spring = (o: { hw?: number; hv?: number }, want: number) => {
      if (this.reduced) {
        o.hw = want;
        o.hv = 0;
        return;
      }
      const h = Math.min(dt, 1 / 30);
      const hw = o.hw ?? 0;
      const hv = (o.hv ?? 0) + (230 * (want - hw) - 14 * (o.hv ?? 0)) * h;
      o.hv = hv;
      o.hw = Math.max(0, hw + hv * h);
    };
    for (const g of this.goo.values()) {
      let A: N | null = null;
      let B: N | null = null;
      if (g.node) {
        B = this.byId.get(g.node) ?? null;
        A = B ? this.anchorOf(g, B) : null;
      } else if (g.to) {
        // группа к группе (решение 256): слизь между самими пузырями — каждый ближний пузырь тянется к ближним пузырям
        // другой группы, как одиночный пузырь к группе. Не больше двух шеек у пузыря и LINKS на всё — иначе каша.
        const live = (g.links ??= new Map());
        const cand: { a: N; b: N; gap: number }[] = [];
        // свёрнутая группа тянется к соседям самой каплей (решение 282): вместо её пузырей — один «пузырь»-капля
        const fc = this.folded.has(g.from) ? this.cmap.get(g.from) : undefined;
        const visibleFrom = this.nodes.some((n) => n.cluster === g.from && n.a >= 0.5);
        const drop: N | null =
          fc && !visibleFrom
            ? ({ id: `__drop:${g.from}`, x: fc.x, y: fc.y, r: this.foldR(fc), cluster: g.from, hue: fc.th ?? fc.hue, a: 1 } as unknown as N)
            : null;
        // и в обратную сторону: развёрнутая группа тянется к свёрнутой — к её капле
        const tc = this.folded.has(g.to) ? this.cmap.get(g.to) : undefined;
        const visibleTo = this.nodes.some((n) => n.cluster === g.to && n.a >= 0.5);
        const dropTo: N | null =
          tc && !visibleTo ? ({ id: `__drop:${g.to}`, x: tc.x, y: tc.y, r: this.foldR(tc), cluster: g.to, hue: tc.th ?? tc.hue, a: 1 } as unknown as N) : null;
        for (const a of drop ? [drop] : this.nodes) {
          if (a.cluster !== g.from || a.a < 0.5) continue;
          for (const b of dropTo ? [dropTo] : this.nodes) {
            if (b.cluster !== g.to || b.a < 0.5) continue;
            const gap = Math.hypot(a.x - b.x, a.y - b.y) * k - R(a) - R(b);
            if (gap < Math.max(1.7 * Math.min(R(a), R(b)), 64)) cand.push({ a, b, gap });
          }
        }
        cand.sort((x, y) => x.gap - y.gap);
        const per = new Map<N, number>();
        const want = new Set<string>();
        for (const q of cand) {
          if (want.size >= LINKS) break;
          if ((per.get(q.a) ?? 0) >= 2 || (per.get(q.b) ?? 0) >= 2) continue;
          per.set(q.a, (per.get(q.a) ?? 0) + 1);
          per.set(q.b, (per.get(q.b) ?? 0) + 1);
          const key = `${q.a.id}|${q.b.id}`;
          want.add(key);
          if (!live.has(key)) live.set(key, { a: q.a.id, b: q.b.id });
        }
        const grow = clamp(g.grow ?? 1, 0, 1);
        for (const [key, L] of live) {
          const a = this.byId.get(L.a) ?? (drop && L.a === drop.id ? drop : undefined);
          const b = this.byId.get(L.b) ?? (dropTo && L.b === dropTo.id ? dropTo : undefined);
          if (!a || !b) {
            live.delete(key);
            continue;
          }
          const x1 = a.x * k + cx;
          const y1 = a.y * k + cy;
          const x2 = b.x * k + cx;
          const y2 = b.y * k + cy;
          const r1 = R(a);
          const r2 = R(b);
          const rm = Math.min(r1, r2);
          const st = clamp((Math.hypot(x2 - x1, y2 - y1) - r1 - r2) / Math.max(1.7 * rm, 64), 0, 1);
          const on = want.has(key);
          // тянешь — нитка истончается всё быстрее и сходится к месту разрыва, основание сужается вместе с ней
          const hwWant = on ? rm * 0.62 * grow * Math.pow(1 - st, 1.6) : 0;
          const thWant = (0.18 + 0.78 * grow) * (1 - 0.72 * st);
          spring(L, hwWant);
          L.th = L.th == null ? thWant : L.th + (thWant - L.th) * f;
          if (!on && L.hw < 0.3) {
            live.delete(key);
            continue;
          }
          if (L.hw < 0.15 || !neckPath(ctx, x1, y1, r1, x2, y2, r2, L.hw, L.th)) continue;
          paint(x1, y1, a.th ?? a.hue, x2, y2, b.th ?? b.hue, 0.55 + 0.45 * grow);
        }
        g.hw = Math.max(0, ...[...live.values()].map((L) => L.hw ?? 0));
        continue;
      }
      if (!A || !B) continue;
      const x1 = A.x * k + cx;
      const y1 = A.y * k + cy;
      const x2 = B.x * k + cx;
      const y2 = B.y * k + cy;
      const r1 = R(A);
      const r2 = R(B);
      const rm = Math.min(r1, r2);
      const tear = g.tear ?? Math.max(1.7 * rm, 64);
      const gap = Math.hypot(x2 - x1, y2 - y1) - r1 - r2;
      const st = clamp(gap / tear, 0, 1);
      const grow = clamp(g.grow ?? 1, 0, 1);
      // шейка тоньше с растяжением и сходится в точку у разрыва; ручки — по касательной, нахлёстов нет
      const hwWant = rm * 0.62 * grow * Math.pow(1 - st, 1.6);
      const thWant = (0.18 + 0.78 * grow) * (1 - 0.72 * st);
      spring(g, hwWant);
      g.th = g.th == null ? thWant : g.th + (thWant - g.th) * f;
      if ((g.hw ?? 0) < 0.15 || !neckPath(ctx, x1, y1, r1, x2, y2, r2, g.hw ?? 0, g.th)) continue;
      paint(x1, y1, A.th ?? A.hue, x2, y2, B.th ?? B.hue, 0.55 + 0.45 * grow);
    }
    // остатки порванной шейки втягиваются каждый в свой пузырь и тают
    const now = performance.now();
    for (const d of this.drips) {
      const m = this.byId.get(d.at);
      if (!m) continue;
      const t = clamp((now - d.t0) / 420, 0, 1);
      const e = 1 - Math.pow(1 - t, 3);
      const r1 = R(m);
      const x1 = m.x * k + cx;
      const y1 = m.y * k + cy;
      const r2 = Math.max(0.5, d.r * s * (1 - e * 0.9));
      const L = r1 + d.len * k * (1 - e) + r2 * 0.3;
      const x2 = x1 + d.ux * L;
      const y2 = y1 + d.uy * L;
      const h = m.th ?? m.hue;
      if (neckPath(ctx, x1, y1, r1, x2, y2, r2, r2 * 1.1, 0.32 * (1 - e) + 0.08)) paint(x1, y1, h, x2, y2, h, 1 - t * 0.5);
      ctx.beginPath();
      ctx.arc(x2, y2, r2, 0, Math.PI * 2);
      ctx.fill();
    }
    for (const d of this.drops) {
      const t = clamp((now - d.t0) / 520, 0, 1);
      ctx.beginPath();
      ctx.arc(d.x * k + cx, d.y * k + cy, d.r * s * (1 - t * 0.7), 0, Math.PI * 2);
      ctx.fillStyle = dark ? this.color(0.66, 0.15, d.hue, 0.7 * (1 - t)) : this.color(0.8, 0.14, d.hue, 0.85 * (1 - t));
      ctx.fill();
    }
  }

  private color(l: number, c: number, hue: number, a: number, gray = false) {
    // оттенок мог не посчитаться (пустая группа при переливе цвета) — один битый цвет ронял весь кадр графа
    if (!Number.isFinite(hue)) hue = 265;
    if (!Number.isFinite(a)) a = 0;
    return `oklch(${l} ${(gray ? c * 0.12 : c * this.cm).toFixed(3)} ${hue} / ${a})`;
  }

  private draw(k: number, s: number, cx: number, cy: number, far: number) {
    const ctx = this.ctx;
    const d = this.dpr;
    ctx.setTransform(d, 0, 0, d, 0, 0);
    ctx.clearRect(0, 0, this.w, this.h);
    const dark = this.dark;

    // световые поля кластеров; опустевшая группа гаснет плавно (ga), группа, которую тащат к чужой, меняет цвет (th)
    const fields = [...this.clusters.map((c) => ({ x: c.cx, y: c.cy, r: c.cr, hue: c.th ?? c.hue, gray: !!c.gray, ga: c.ga })), ...this.ghosts];
    for (const c of fields) {
      if (c.ga < 0.01) continue;
      const x = c.x * k + cx;
      const y = c.y * k + cy;
      const R = (c.r + 90) * k * 1.25;
      if (x < -R || x > this.w + R || y < -R || y > this.h + R) continue;
      const g = ctx.createRadialGradient(x, y, 0, x, y, R);
      const a = c.ga;
      if (dark) {
        // тёмная (вариант RD-V1-A): фон почти чёрный, под группой лишь лёгкое дыхание цвета — пятна не спорят с ореолами пузырей
        g.addColorStop(0, this.color(0.5, 0.13, c.hue, 0.1 * a, c.gray));
        g.addColorStop(0.55, this.color(0.45, 0.12, c.hue, 0.04 * a, c.gray));
        g.addColorStop(1, this.color(0.4, 0.1, c.hue, 0));
      } else {
        // поле света под кластером: чистый цвет, без молочной дымки
        g.addColorStop(0, this.color(0.9, 0.1, c.hue, 0.7 * a, c.gray));
        g.addColorStop(0.55, this.color(0.93, 0.075, c.hue, 0.3 * a, c.gray));
        g.addColorStop(1, this.color(0.96, 0.05, c.hue, 0));
      }
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, R, 0, Math.PI * 2);
      ctx.fill();
      if (far > 0.02) {
        // вдали кластер читается как цельный «остров»
        const r = c.r * k + 12;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fillStyle = dark ? this.color(0.6, 0.1, c.hue, 0.1 * far * a, c.gray) : `rgba(255,255,255,${0.42 * far * a})`;
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = dark ? `rgba(255,255,255,${0.14 * far * a})` : `rgba(255,255,255,${0.9 * far * a})`;
        ctx.stroke();
      }
    }

    if (this.goo.size || this.drips.length || this.drops.length) this.drawGoo(k, s, cx, cy, this.dtLast);
    // волна по краю принявшей группы после слияния
    if (this.ripples.length) {
      const now = performance.now();
      this.ripples = this.ripples.filter((r) => now - r.t0 < 900);
      for (const r of this.ripples) {
        const t = (now - r.t0) / 900;
        const e = 1 - Math.pow(1 - t, 2);
        ctx.beginPath();
        ctx.arc(r.x * k + cx, r.y * k + cy, (r.r + 24 * e) * k, 0, Math.PI * 2);
        ctx.strokeStyle = this.color(dark ? 0.7 : 0.66, 0.15, r.hue, 0.55 * (1 - t));
        ctx.lineWidth = 2.5 * (1 - t) + 0.5;
        ctx.stroke();
      }
      this.request();
    }

    // семья цели (решение 277): мягкий круг под целью и её шагами и тонкие лучи от цели к каждому шагу;
    // на отдалении шаги спрятаны в цель — и круг с лучами не нужен
    if (this.level !== 0) {
      const fam = new Map<N, N[]>();
      for (const n of this.nodes) {
        if (!n.parent || n.a < 0.05) continue;
        const g = this.byId.get(n.parent);
        if (!g || g.a < 0.05) continue;
        (fam.get(g) ?? fam.set(g, []).get(g)!).push(n);
      }
      for (const [g, kids] of fam) {
        const gx = g.x * k + cx;
        const gy = g.y * k + cy;
        const reach = Math.max(...kids.map((n) => Math.hypot(n.x - g.x, n.y - g.y) + n.r)) * k + 14 * k;
        const a = Math.min(g.a, 1);
        const grad = ctx.createRadialGradient(gx, gy, g.r * k * 0.6, gx, gy, reach);
        grad.addColorStop(0, this.color(dark ? 0.6 : 0.86, 0.1, g.hue, 0.22 * a));
        grad.addColorStop(0.75, this.color(dark ? 0.55 : 0.88, 0.08, g.hue, 0.1 * a));
        grad.addColorStop(1, this.color(dark ? 0.55 : 0.88, 0.08, g.hue, 0));
        ctx.beginPath();
        ctx.arc(gx, gy, reach, 0, Math.PI * 2);
        ctx.fillStyle = grad;
        ctx.fill();
        ctx.lineWidth = Math.max(0.8, 1.1 * k);
        for (const n of kids) {
          const dx = n.x - g.x;
          const dy = n.y - g.y;
          const d = Math.hypot(dx, dy) || 1;
          const x1 = gx + (dx / d) * g.r * sizeScale(k) * k * 0;
          ctx.beginPath();
          ctx.moveTo(gx + (dx / d) * (g.r + 2) * k + x1 * 0, gy + (dy / d) * (g.r + 2) * k);
          ctx.lineTo(gx + (dx / d) * (d - n.r - 2) * k, gy + (dy / d) * (d - n.r - 2) * k);
          ctx.strokeStyle = this.color(dark ? 0.7 : 0.6, 0.12, g.hue, 0.28 * Math.min(a, n.a));
          ctx.stroke();
        }
      }
    }

    // связи
    const hover = this.hover;
    ctx.lineCap = 'round';
    for (const l of this.links) {
      const a = Math.min(l.s.a, l.t.a);
      if (a < 0.05) continue;
      const x1 = l.s.x * k + cx;
      const y1 = l.s.y * k + cy;
      const x2 = l.t.x * k + cx;
      const y2 = l.t.y * k + cy;
      if ((x1 < -50 && x2 < -50) || (x1 > this.w + 50 && x2 > this.w + 50) || (y1 < -50 && y2 < -50) || (y1 > this.h + 50 && y2 > this.h + 50)) continue;
      const dx = x2 - x1;
      const dy = y2 - y1;
      const dist = Math.hypot(dx, dy) || 1;
      const ux = dx / dist;
      const uy = dy / dist;
      const r1 = l.s.r * s * vis(l.s);
      const r2 = l.t.r * s * vis(l.t);
      if (dist < r1 + r2 + 2) continue;
      const ax = x1 + ux * r1;
      const ay = y1 + uy * r1;
      const bx = x2 - ux * r2;
      const by = y2 - uy * r2;
      const mx = (ax + bx) / 2 - uy * dist * l.bend;
      const my = (ay + by) / 2 + ux * dist * l.bend;
      const active = hover != null && (l.s.id === hover || l.t.id === hover);
      // «Продолжение» видно внутри своего острова; между островами — только у пузыря под курсором. Иначе граф снова зарастает паутиной.
      const near = !l.quiet && (l.kind !== 'continues' || l.s.cluster === l.t.cluster);
      if (!near && !active) continue;
      const base = l.kind === 'depends' ? 0.5 : l.kind === 'part' ? 0.4 : l.kind === 'continues' ? 0.36 : 0.3;
      // На Изнанке всё бледное, и линии терялись совсем: там они рисуются заметнее, чтобы было видно, что из чего выросло.
      const alpha = Math.min(0.95, (hover == null ? base * (this.o.mirror ? 1.9 : 1) : active ? 0.95 : 0.07) * a * (far > 0.5 ? 0.5 : 1));
      const g = ctx.createLinearGradient(ax, ay, bx, by);
      const L = dark ? 0.74 : 0.62;
      g.addColorStop(0, this.color(L, 0.13, l.s.th ?? l.s.hue, alpha));
      g.addColorStop(1, this.color(L, 0.13, l.t.th ?? l.t.hue, alpha));
      ctx.strokeStyle = g;
      ctx.lineWidth = (l.kind === 'related' ? 1.2 : 1.7) * clamp(s, 0.6, 1.4) * (active ? 1.35 : 1) * (this.o.mirror ? 1.25 : 1);
      ctx.setLineDash(l.kind === 'related' ? [1.5, 6] : []);
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.quadraticCurveTo(mx, my, bx, by);
      ctx.stroke();
      if (l.guess && alpha > 0.12) {
        // связь додумана: кружок со знаком вопроса посередине линии
        ctx.setLineDash([]);
        const qx = 0.25 * ax + 0.5 * mx + 0.25 * bx;
        const qy = 0.25 * ay + 0.5 * my + 0.25 * by;
        const qr = 8 * clamp(s, 0.7, 1.25);
        ctx.beginPath();
        ctx.arc(qx, qy, qr, 0, Math.PI * 2);
        ctx.fillStyle = dark ? 'rgba(30,32,44,0.95)' : 'rgba(255,255,255,0.96)';
        ctx.fill();
        ctx.lineWidth = 1.4;
        ctx.strokeStyle = 'oklch(0.74 0.15 70)';
        ctx.stroke();
        ctx.fillStyle = 'oklch(0.6 0.16 60)';
        ctx.font = `700 ${Math.round(qr * 1.25)}px -apple-system, system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('?', qx, qy + 0.5);
      }
      if (l.kind === 'continues' && alpha > 0.1) {
        // стрелка смотрит на новую задачу: линия читается «из этого выросло то»
        const vx = ax - mx;
        const vy = ay - my;
        const vl = Math.hypot(vx, vy) || 1;
        const k = 6.5 * clamp(s, 0.6, 1.3);
        const px = (-vy / vl) * k * 0.55;
        const py = (vx / vl) * k * 0.55;
        const tx = ax - (vx / vl) * k;
        const ty = ay - (vy / vl) * k;
        ctx.setLineDash([]);
        ctx.fillStyle = this.color(L, 0.13, l.s.hue, Math.min(1, alpha * 1.6));
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(tx + px, ty + py);
        ctx.lineTo(tx - px, ty - py);
        ctx.closePath();
        ctx.fill();
      }
      if (l.kind === 'depends') {
        ctx.setLineDash([]);
        ctx.fillStyle = this.color(L, 0.13, l.t.hue, Math.min(1, alpha * 1.6));
        ctx.beginPath();
        ctx.arc(bx, by, 3 * clamp(s, 0.6, 1.3), 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.setLineDash([]);
  }
}

/**
 * Жидкая шейка между двумя кругами — как перемычка между каплями в лава-лампе. Крепится к каждому кругу дугой
 * ±th (рад), посередине зазора сужается до ширины 2·hw; кривые уходят от кругов по касательной и входят в талию вдоль оси,
 * поэтому не перехлёстываются ни при каком растяжении: истончаясь, шейка сходится в точку.
 * Путь замыкается по ближним дугам — он закрывает только промежуток между кругами (сами круги — пузыри поверх).
 */
/** Группа к группе: не больше стольких шеек сразу. */
const LINKS = 10;

function neckPath(ctx: CanvasRenderingContext2D, x1: number, y1: number, r1: number, x2: number, y2: number, r2: number, hw: number, th: number) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const d = Math.hypot(dx, dy);
  if (d < 1 || d <= Math.abs(r1 - r2) + 1) return false;
  const a = Math.atan2(dy, dx);
  const ux = dx / d;
  const uy = dy / d;
  const nx = -uy;
  const ny = ux;
  const t1 = clamp(th, 0.05, 1.2);
  const t2 = t1;
  // талия не шире места крепления — иначе шейка вздувается
  const h = Math.min(hw, 0.9 * r1 * Math.sin(t1), 0.9 * r2 * Math.sin(t2));
  const m = (r1 + d - r2) / 2;
  const Mx = x1 + ux * m;
  const My = y1 + uy * m;
  const P = (x: number, y: number, ang: number, r: number) => [x + Math.cos(ang) * r, y + Math.sin(ang) * r];
  const A1 = P(x1, y1, a + t1, r1);
  const A2 = P(x1, y1, a - t1, r1);
  const B1 = P(x2, y2, a + Math.PI - t2, r2);
  const B2 = P(x2, y2, a + Math.PI + t2, r2);
  const W1 = [Mx + nx * h, My + ny * h];
  const W2 = [Mx - nx * h, My - ny * h];
  const La = Math.max(1.5, m - r1 * Math.cos(t1)) * 0.6;
  const Lb = Math.max(1.5, d - r2 * Math.cos(t2) - m) * 0.6;
  const tA1 = a + t1 - Math.PI / 2;
  const tA2 = a - t1 + Math.PI / 2;
  const tB1 = a + Math.PI / 2 - t2;
  const tB2 = a + Math.PI / 2 + t2;
  // Ручка кривой не заходит за ось нитки (решение 259): раньше при сильном растяжении верхний край нырял под нижний,
  // края накладывались и получался излом. Теперь каждая сторона остаётся на своей половине, не ближе трети талии к оси.
  const keep = (px: number, py: number, side: 1 | -1): [number, number] => {
    const off = (px - x1) * nx + (py - y1) * ny;
    const min = h * 0.34;
    if (side * off >= min) return [px, py];
    const fix = side * min - off;
    return [px + nx * fix, py + ny * fix];
  };
  const c1 = keep(A1[0] + Math.cos(tA1) * La, A1[1] + Math.sin(tA1) * La, 1);
  const c2 = keep(B1[0] - Math.cos(tB1) * Lb, B1[1] - Math.sin(tB1) * Lb, 1);
  const c3 = keep(B2[0] + Math.cos(tB2) * Lb, B2[1] + Math.sin(tB2) * Lb, -1);
  const c4 = keep(A2[0] + Math.cos(tA2) * La, A2[1] + Math.sin(tA2) * La, -1);
  ctx.beginPath();
  ctx.moveTo(A1[0], A1[1]);
  ctx.bezierCurveTo(c1[0], c1[1], W1[0] - ux * La, W1[1] - uy * La, W1[0], W1[1]);
  ctx.bezierCurveTo(W1[0] + ux * Lb, W1[1] + uy * Lb, c2[0], c2[1], B1[0], B1[1]);
  ctx.arc(x2, y2, r2, a + Math.PI - t2, a + Math.PI + t2, false);
  ctx.bezierCurveTo(c3[0], c3[1], W2[0] + ux * Lb, W2[1] + uy * Lb, W2[0], W2[1]);
  ctx.bezierCurveTo(W2[0] - ux * La, W2[1] - uy * La, c4[0], c4[1], A2[0], A2[1]);
  ctx.arc(x1, y1, r1, a - t1, a + t1, false);
  ctx.closePath();
  return true;
}

/** Видимый масштаб пузыря: обычный — от нуля с пружиной; на ленте времени — от 0,6, чтобы проступал, а не выскакивал. */
const vis = (n: { a: number; fade?: boolean }) => (n.fade ? 0.6 + 0.4 * n.a : n.a);

const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/** Сопротивление за границей масштаба: движение замедляется, как резинка. */
function lerpResist(from: number, to: number, limit: number, hard: number) {
  const over = Math.abs(Math.log(to / limit));
  const span = Math.abs(Math.log(hard / limit));
  const eased = span * (1 - Math.exp(-over / span));
  return limit * Math.exp(Math.sign(Math.log(to / limit)) * eased);
}
