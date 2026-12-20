/**
 * Плотная расстановка групп (пузырь graph-gaps, 19.12.2026).
 *
 * Группы, поставленные руками, раньше стояли на запомненных местах и умели только расступаться. Пузыри принимали, группы
 * худели или пропадали совсем, а места оставались прежними: между группами зияли дыры на пол-экрана.
 *
 * Теперь места, которые поставил человек, задают только взаимное расположение: кто левее, кто выше. Расстояние
 * между соседями всегда одно и то же: группы стягиваются к общему центру, пока не встанут вплотную с зазором gap.
 * Так держат плотность холсты с автораскладкой: притяжение к центру плюс столкновения. Расчёт зависит только от мест
 * и размеров, поэтому одни и те же данные дают одну и ту же картину и ничего не дёргается.
 */
export interface PackPt {
  x: number;
  y: number;
  r: number;
}

/** Развести круги, чтобы между любыми двумя остался зазор gap. Крупный круг сдвигается меньше мелкого. */
export function separate(pts: PackPt[], gap: number, passes = 80) {
  for (let it = 0; it < passes; it++) {
    let moved = false;
    for (let i = 0; i < pts.length; i++) {
      for (let j = i + 1; j < pts.length; j++) {
        const a = pts[i];
        const b = pts[j];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let d = Math.hypot(dx, dy);
        if (d < 0.01) {
          // два центра в одной точке: развести по горизонтали, а не бросать в случайную сторону
          dx = 1;
          dy = 0;
          d = 1;
        }
        const min = a.r + b.r + gap;
        if (d >= min - 0.5) continue;
        const push = min - d;
        // доли по площади: так общий центр (по площади) стоит на месте, и картина не уползает в сторону
        const ma = a.r * a.r || 1;
        const mb = b.r * b.r || 1;
        const wa = mb / (ma + mb);
        a.x -= (dx / d) * push * wa;
        a.y -= (dy / d) * push * wa;
        b.x += (dx / d) * push * (1 - wa);
        b.y += (dy / d) * push * (1 - wa);
        moved = true;
      }
    }
    if (!moved) return;
  }
}

/**
 * Стянуть группы друг к другу без пустот: каждая едет к общему центру (центр считается по площади групп), пока не упрётся
 * в соседку. Взаимное расположение остаётся: кто стоял левее, тот и стоит левее. Меняет pts на месте.
 */
export function packGroups(pts: PackPt[], gap: number) {
  if (pts.length < 2) return separate(pts, gap);
  const start = pts.map((p) => ({ x: p.x, y: p.y }));
  separate(pts, gap);
  for (let it = 0; it < 600; it++) {
    let sw = 0;
    let cx = 0;
    let cy = 0;
    for (const p of pts) {
      const w = p.r * p.r || 1;
      sw += w;
      cx += p.x * w;
      cy += p.y * w;
    }
    cx /= sw;
    cy /= sw;
    const was = pts.map((p) => ({ x: p.x, y: p.y }));
    for (const p of pts) {
      p.x += (cx - p.x) * 0.08;
      p.y += (cy - p.y) * 0.08;
    }
    separate(pts, gap, 8);
    let step = 0;
    pts.forEach((p, i) => (step += Math.abs(p.x - was[i].x) + Math.abs(p.y - was[i].y)));
    if (step / pts.length < 0.05) break;
  }
  separate(pts, gap, 200);
  // Новая картина ложится на прежнюю как можно ближе: тот же поворот, то же место. Без этого стягивание проворачивало
  // плотную кучку, и группы, которые уже стояли вплотную, при каждом пересчёте съезжали по кругу. Подгонка устойчивая:
  // группа, которая сдвинулась сильно (её бросили далеко), почти не голосует, поэтому подъезжает она, а не все к ней.
  const fixed = pts.map((p) => ({ x: p.x, y: p.y }));
  const area = pts.map((p) => p.r * p.r || 1);
  let wt = area.slice();
  let best = { c: 1, s: 0, tx: 0, ty: 0 };
  for (let round = 0; round < 6; round++) {
    let sw = 0;
    let ax = 0;
    let ay = 0;
    let bx = 0;
    let by = 0;
    fixed.forEach((p, i) => {
      sw += wt[i];
      ax += p.x * wt[i];
      ay += p.y * wt[i];
      bx += start[i].x * wt[i];
      by += start[i].y * wt[i];
    });
    ax /= sw;
    ay /= sw;
    bx /= sw;
    by /= sw;
    let sn = 0;
    let cs = 0;
    fixed.forEach((p, i) => {
      const x = p.x - ax;
      const y = p.y - ay;
      const u = start[i].x - bx;
      const v = start[i].y - by;
      sn += wt[i] * (x * v - y * u);
      cs += wt[i] * (x * u + y * v);
    });
    const t = Math.atan2(sn, cs);
    const c = Math.cos(t);
    const s = Math.sin(t);
    best = { c, s, tx: bx - (ax * c - ay * s), ty: by - (ax * s + ay * c) };
    // кто после подгонки далеко от прежнего места — тот и переехал; его голос слабеет
    wt = fixed.map((p, i) => {
      const x = p.x * c - p.y * s + best.tx;
      const y = p.x * s + p.y * c + best.ty;
      const d = Math.hypot(x - start[i].x, y - start[i].y) / Math.max(40, pts[i].r);
      return area[i] / (1 + d * d);
    });
  }
  pts.forEach((p, i) => {
    p.x = fixed[i].x * best.c - fixed[i].y * best.s + best.tx;
    p.y = fixed[i].x * best.s + fixed[i].y * best.c + best.ty;
  });
}

/** Самый широкий пустой зазор между группой и её ближайшей соседкой: проба плотности. */
export function widestGap(pts: PackPt[]) {
  let worst = 0;
  for (const a of pts) {
    let near = Infinity;
    for (const b of pts) if (a !== b) near = Math.min(near, Math.hypot(a.x - b.x, a.y - b.y) - a.r - b.r);
    if (near < Infinity) worst = Math.max(worst, near);
  }
  return worst;
}
