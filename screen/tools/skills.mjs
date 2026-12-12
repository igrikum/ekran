/**
 * Кандидаты в скиллы (пузырь skill-mining, 07.12.2026): Экран ищет среди пузырей этого экрана и подключённых проектов
 * дела, которые повторились три раза и больше, — из них можно сделать свой скилл Claude.
 * Только чтение чужих данных: проекты не меняются. Здесь — чистая логика без данных Экрана: её зовёт команда screen skills.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

export const SKILL_MIN = 3;
export const SKILL_IDLE_DAYS = 30;
/** Пузыри-кандидаты заводятся с этой приставкой: сами в поиск не попадают. */
export const SKILL_PREFIX = 'skc-';
const DAY = 864e5;
/** «раз» по-русски: 1 раз, 3 раза, 22 раза, 11 раз. */
export const timesRu = (n) => `${n} ${n % 10 >= 2 && n % 10 <= 4 && !(n % 100 >= 12 && n % 100 <= 14) ? 'раза' : 'раз'}`;

const safe = (file, fallback) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
};
const stem = (w) => (w.length > 5 ? w.slice(0, Math.max(4, w.length - 2)) : w);
// слова, которые ничего не различают: служебные, «экран», «задача», «пользователь»
const STOP = new Set(
  'чтобы когда котор который можно нужно сразу только экран экране экрана экрану claude пузыр задач задачи задача with that this from what when screen ekran bubble task сделать сдела после перед через своим свой своё своих новый новая новое новые теперь сейчас больше меньше всех всё весь если есть было будет один одна одно одной дела делать очень даже просто также тоже чего чему него нему этот этой этого этом эти этих того тому такой такие пользовате польз хочет хочу надо user users your have should into about пожалуйста пожалуйс please какая какой какие какую одну одного одном сам сама сами самый вообще опять снова ладно короче'.split(' '),
);
// брань в словах пользователя — чувство, а не предмет дела
const RUDE = /^(\u0431\u043b\u044f|\u0445\u0443[\u0439\u044f\u0435\u0451]|\u043f\u0438\u0437\u0434|[\u0435\u0451]\u0431[\u0430\u043d\u0443]|\u0441\u0443\u043a[\u0430\u0438])/; // корни записаны кодами: в открытой копии их не должно быть буквами
export const skillWords = (s) =>
  String(s ?? '')
    .toLowerCase()
    .split(/[^a-zа-яё0-9]+/i)
    .filter((w) => w.length > 3 && !STOP.has(w) && !RUDE.test(w))
    .map(stem)
    .filter((w) => !STOP.has(w));
/** Формы одного слова: одно начинается с другого или у них общее начало из пяти букв. */
export const sameWord = (a, b) => a.startsWith(b) || b.startsWith(a) || (a.length >= 5 && b.length >= 5 && a.slice(0, 5) === b.slice(0, 5));
const jac = (a, b) => {
  let n = 0;
  for (const x of a) if (b.has(x)) n++;
  return n / Math.max(1, a.size + b.size - n);
};
/** Сколько общих из меньшего набора. */
export const shareOf = (a, b) => {
  const A = new Set(a);
  let n = 0;
  for (const x of b) if (A.has(x)) n++;
  return n / Math.max(1, Math.min(A.size, new Set(b).size));
};

/** Не работа Claude: идеи, отменённое, учебные примеры, карточки «Три идеи недели», сами кандидаты в скиллы. */
const skip = (b) => b.status === 'idea' || (b.archived?.reason && b.status !== 'done') || b.demo || b.lesson || /^(ideas-week-|lesson-)/.test(b.id) || String(b.id).startsWith(SKILL_PREFIX);

/**
 * Задачи всех мест: название, суть, слова пользователя (цитата пузыря и привязанные куски сообщений).
 * places: [{ name, title, data }] — data — папка данных экрана.
 */
export function loadTasks(places) {
  const out = [];
  for (const p of places) {
    const g = safe(path.join(p.data, 'graph.json'), null);
    if (!g || !Array.isArray(g.bubbles)) continue;
    const packed = safe(path.join(p.data, 'archive.json'), { bubbles: [] })?.bubbles ?? [];
    const have = new Set(g.bubbles.map((b) => b.id));
    const bubbles = [...g.bubbles, ...packed.filter((b) => !have.has(b.id))];
    const said = new Map();
    const mdir = path.join(p.data, 'messages');
    if (fs.existsSync(mdir))
      for (const f of fs.readdirSync(mdir)) {
        if (!f.endsWith('.json')) continue;
        for (const fr of safe(path.join(mdir, f), {})?.fragments ?? []) if (fr?.bubble && fr.quote) said.set(fr.bubble, `${said.get(fr.bubble) ?? ''} ${fr.quote}`);
      }
    const comments = safe(path.join(p.data, 'comments.json'), []);
    const remarks = new Map();
    for (const c of Array.isArray(comments) ? comments : []) if (c?.author === 'user' && !c.answerTo && String(c.text ?? '').trim().length > 8) remarks.set(c.bubbleId, [...(remarks.get(c.bubbleId) ?? []), String(c.text).trim()]);
    for (const b of bubbles) {
      if (!b?.id || !b.title || skip(b)) continue;
      const t = new Set(skillWords(b.title));
      const words = new Set([...t, ...skillWords(b.summary), ...skillWords(b.quote), ...skillWords(said.get(b.id))]);
      // вернулась после «готово»: значит, с первого раза вышло не так
      const back = (b.history ?? []).filter((h) => h.type === 'status' && h.from === 'done' && (h.to === 'working' || h.to === 'new')).length;
      out.push({ place: p.name, placeTitle: p.title ?? p.name, id: b.id, title: b.title, status: b.status, day: String(b.createdAt ?? b.updatedAt ?? '').slice(0, 10), t, words, back, remarks: remarks.get(b.id) ?? [] });
    }
  }
  return out;
}

/**
 * Дела, которые повторились: пары редких слов, общие для трёх задач и больше (хотя бы одно слово — из названия);
 * пары с теми же задачами сливаются в одно дело. Выше — то, что повторялось в разные дни, в разных проектах,
 * и где названия задач похожи друг на друга (это одно действие, а не одна тема).
 */
export function mineSkills(places, { min = SKILL_MIN } = {}) {
  const tasks = loadTasks(places);
  const df = new Map();
  for (const x of tasks) for (const w of x.words) df.set(w, (df.get(w) ?? 0) + 1);
  const cap = Math.max(8, tasks.length * 0.06);
  const pairs = new Map();
  for (const x of tasks) {
    const ws = [...x.words].filter((w) => df.get(w) >= min && df.get(w) <= cap).sort();
    for (let i = 0; i < ws.length; i++)
      for (let j = i + 1; j < ws.length; j++) {
        if (!x.t.has(ws[i]) && !x.t.has(ws[j])) continue;
        // две формы одного слова («банк» и «банка», «кадр» и «кадры») — не пара: так склеивалось всё, где есть это слово
        if (sameWord(ws[i], ws[j])) continue;
        const k = `${ws[i]}+${ws[j]}`;
        if (!pairs.has(k)) pairs.set(k, new Set());
        pairs.get(k).add(x);
      }
  }
  const themes = [...pairs].filter(([, s]) => s.size >= min).sort((a, b) => b[1].size - a[1].size || (a[0] < b[0] ? -1 : 1));
  // Каждая группа помнит своё ядро — задачи первой, самой частой пары слов. Новая пара входит в группу, только если
  // почти вся лежит в ядре: иначе группа шла цепочкой от соседа к соседу и склеивала разные дела по одному общему
  // слову («Банк: аниматик быстрее» — 56 задач: аниматики, фоны, Happy Wan, скилл Google Flow; обновление до v54, 08.12.2026).
  const near = (a, b, k) => {
    let n = 0;
    for (const x of a) if (b.has(x)) n++;
    return n / Math.min(a.size, b.size) >= k;
  };
  const out = [];
  for (const [k, s] of themes) {
    const m = out.find((o) => near(s, o.core, 0.6));
    if (m) {
      m.keys.push(k);
      for (const x of s) m.set.add(x);
    } else out.push({ keys: [k], core: new Set(s), set: new Set(s) });
  }
  // второй проход: ядро одной группы почти целиком лежит в другой — одно дело («Открыть Экран» и «Запустить Экран»)
  for (let moved = true; moved; ) {
    moved = false;
    for (let i = 0; i < out.length && !moved; i++)
      for (let j = i + 1; j < out.length && !moved; j++) {
        if (!near(out[j].core, out[i].set, 0.6) && !near(out[i].core, out[j].set, 0.6)) continue;
        out[i].keys.push(...out[j].keys);
        for (const x of out[j].set) out[i].set.add(x);
        for (const x of out[j].core) out[i].core.add(x);
        out.splice(j, 1);
        moved = true;
      }
  }
  return out
    .map((o) => describeSkill([...o.set], o.keys))
    .filter((c) => c.members.length >= min)
    .sort((a, b) => b.score - a.score || b.members.length - a.members.length);
}

/** Кандидат из набора задач: название дела, где ошибался, оценка (выше — чаще, в разные дни, в разных проектах, похожими словами). */
export function describeSkill(list, keys = []) {
  const members = [...new Set(list)].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
  let sum = 0;
  let cnt = 0;
  const near = new Map(members.map((x) => [x, 0]));
  for (let i = 0; i < members.length; i++)
    for (let j = i + 1; j < members.length; j++) {
      const v = jac(members[i].t, members[j].t);
      sum += v;
      cnt++;
      near.set(members[i], near.get(members[i]) + v);
      near.set(members[j], near.get(members[j]) + v);
    }
  const sim = cnt ? sum / cnt : 0;
  const days = new Set(members.map((x) => x.day)).size;
  const placesN = new Set(members.map((x) => x.place)).size;
  // название дела — самая «средняя» задача: на неё больше всего похожи остальные
  const label = members.length ? [...near].sort((a, b) => b[1] - a[1] || a[0].title.length - b[0].title.length)[0][0].title : '';
  const mistakes = [];
  for (const x of members) {
    const r = x.remarks.find((t) => /(^|[\s,.!?«(])(не (вижу|то|так|работает|сделал|понял|надо|нужно|видно|видел|открыва|показ|сказал|слыш)|нет\b|опять не|снова не|забыл|почему|зачем|неправ|ошиб|верни|сломал|wrong|forgot|why|doesn't|didn't)/i.test(t)) ?? null;
    if (r) {
      const one = r.replace(/\s+/g, ' ');
      mistakes.push({ title: x.title, place: x.placeTitle, said: one.length > 110 ? `${one.slice(0, 108).replace(/\s+\S*$/, '')}…` : one });
    }
    else if (x.back) mistakes.push({ title: x.title, place: x.placeTitle, back: x.back });
  }
  // одно имя в половине названий («Банк: …», «Элиз, часть …», «… Авелин») — это тема проекта, а не повторяющееся действие
  const names = new Map();
  for (const x of members) {
    const ws = String(x.title).split(/\s+/);
    // имя: первое слово с двоеточием, слово с большой буквы не в начале, слово в кавычках («Закусочная»); формы одного имени — одно имя
    const own = new Set(ws.map((w, i) => (i === 0 ? (/[:,]$/.test(w) ? w : '') : /^[«"„“]?[A-ZА-ЯЁ][a-zа-яё]{2,}/.test(w) ? w : '')).map((w) => stem(w.replace(/[^a-zа-яё0-9]/gi, '').toLowerCase())).filter((w) => w.length > 2 && !STOP.has(w)));
    for (const w of own) names.set(w, (names.get(w) ?? 0) + 1);
  }
  const topName = Math.max(0, ...names.values());
  const topic = members.length && topName / members.length >= 0.4 && sim < 0.3;
  const score = Math.min(members.length, 12) * (0.4 + sim) * Math.min(1, days / 3) * (1 + 0.2 * (placesN - 1)) * (1 + Math.min(3, mistakes.length) * 0.1) * (topic ? 0.35 : 1);
  return { key: keys[0] ?? '', keys, label, members, sim, days, places: placesN, mistakes, score, topic };
}

/** Задачи по словам (для кандидата, которого Claude назвал сам): совпало хотя бы `need` корней из названия, сути или слов пользователя. */
export function tasksLike(places, words, need = 1) {
  const want = [...new Set(skillWords(words))];
  return loadTasks(places).filter((x) => want.filter((w) => [...x.words].some((v) => v.startsWith(w) || w.startsWith(v))).length >= Math.min(need, want.length));
}

/** Ключ задачи — место и id: по нему кандидаты узнаются в следующий раз, даже если их пары слов сменились. */
export const memberKey = (x) => `${x.place}/${x.id}`;

/* ───────── пользование скиллами: хук now --hook видит инструмент Skill ───────── */

/** Записать, что скилл позвали. Файл общий на все проекты (рядом с полкой версий). Ошибки глотает: хук не мешает работе. */
export function noteSkillUse(file, name, at = new Date().toISOString()) {
  try {
    const n = String(name ?? '').trim();
    if (!n) return;
    const v = safe(file, null) ?? { since: at, skills: {} };
    const s = (v.skills ??= {});
    s[n] = { last: at, n: (s[n]?.n ?? 0) + 1 };
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(v, null, 2) + '\n');
    fs.renameSync(tmp, file);
  } catch {
    /* не записалось — ничего страшного */
  }
}
/** С какого дня ведётся учёт: файла нет — заводим сегодня (судить о «месяц не пользовались» можно только через месяц). */
export function skillsUsed(file, at = new Date().toISOString()) {
  const v = safe(file, null);
  if (v?.since) return v;
  const fresh = { since: at, skills: v?.skills ?? {} };
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(fresh, null, 2) + '\n');
  } catch {
    /* только чтение — учёт начнётся с первого вызова скилла */
  }
  return fresh;
}
/**
 * Свои скиллы (~/.claude/skills/<имя>/SKILL.md) и когда ими пользовались. idle — месяц без дела:
 * учёт ведётся месяц и больше, скилл старше месяца и за месяц его ни разу не звали.
 */
export function mySkills(dir, used, t = Date.now(), days = SKILL_IDLE_DAYS) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const name of fs.readdirSync(dir).sort()) {
    const f = path.join(dir, name, 'SKILL.md');
    let st;
    try {
      st = fs.statSync(f);
    } catch {
      continue;
    }
    const hit = Object.entries(used.skills ?? {}).filter(([k]) => k === name || k.split(':').at(-1) === name);
    const last = hit.map(([, v]) => +new Date(v.last) || 0).reduce((a, b) => Math.max(a, b), 0);
    const n = hit.reduce((a, [, v]) => a + (v.n ?? 0), 0);
    const since = +new Date(used.since) || t;
    const born = Math.min(st.mtimeMs, st.birthtimeMs || st.mtimeMs);
    const idle = t - since >= days * DAY && t - born >= days * DAY && t - last >= days * DAY;
    out.push({ name, file: f, last: last ? new Date(last).toISOString() : null, n, idle });
  }
  return out;
}

/* ───────── рисунок кандидата: слова — вёрсткой, не svg ───────── */

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/**
 * Карточка кандидата, как в сценке плана skill-mining: что повторялось (задачи по проектам), где Claude ошибался без скилла,
 * черновик скилла (шаги). steps пустые — черновик ещё пишется.
 */
export function skillArt(c, steps, T, own = []) {
  const n = c.members.length;
  const byPlace = new Map();
  for (const x of c.members) byPlace.set(x.placeTitle, (byPlace.get(x.placeTitle) ?? 0) + 1);
  // одинаковые названия — одной плашкой с числом
  const same = new Map();
  for (const x of [...c.members].reverse()) same.set(x.title, (same.get(x.title) ?? 0) + 1);
  const uniq = [...same].slice(0, 5);
  const chips = uniq.map(([t, k]) => `<span class="chip">${esc(t)}${k > 1 ? ` <b>×${k}</b>` : ''}</span>`).join('');
  const rest = n - uniq.reduce((a, [, k]) => a + k, 0);
  const more = rest > 0 ? `<span class="chip dim">${esc(T(`ещё ${rest}`, `${rest} more`))}</span>` : '';
  const places = [...byPlace].map(([p, k]) => `<span class="pl"><b>${k}</b>${esc(p)}</span>`).join('');
  // ошибки, которые Claude сам выписал в черновике (раздел «Частые ошибки»), точнее найденных по словам
  const mist = own.length ? own : c.mistakes;
  const errs = mist.length
    ? mist
        .slice(0, 3)
        .map((m) => `<div class="er"><i></i><div>${m.title ? `<b>${esc(m.title)}</b>` : ''}<span>${esc(m.text ?? (m.said ? `«${m.said}»` : T('вернулась после «готово»', 'came back after "done"')))}</span></div></div>`)
        .join('')
    : `<div class="er ok"><i></i><div><span>${esc(T('Возвратов и замечаний не было: скилл сбережёт время, а не исправит ошибки', 'No returns or remarks: a skill would save time, not fix mistakes'))}</span></div></div>`;
  const draft = steps.length
    ? steps
        .slice(0, 6)
        .map((s, i) => `<div class="st"><em>${i + 1}</em><span>${esc(s)}</span></div>`)
        .join('')
    : `<div class="st wait"><span>${esc(T('Черновик пишется: Claude прочитает эти задачи и выпишет шаги', 'The draft is being written: Claude will read these tasks and list the steps'))}</span></div>`;
  return (
    '<style>.sk{font:13px/1.4 var(--font,system-ui);color:var(--ink);max-width:600px;margin:auto}.sk .card{border-radius:20px;padding:16px 18px;background:var(--card);box-shadow:0 10px 30px rgba(0,0,0,.08)}' +
    '.sk .top{display:flex;align-items:center;gap:10px}.sk .orb{width:34px;height:34px;border-radius:50%;flex:0 0 34px;background:radial-gradient(circle at 35% 30%,#fff,#c9b6f2 55%,#8f72d6)}.sk .t{font-weight:700;font-size:15px}.sk .sub{color:var(--ink-3);font-size:12px}' +
    '.sk .pls{display:flex;gap:6px;flex-wrap:wrap;margin:10px 0 4px}.sk .pl{display:inline-flex;gap:5px;align-items:baseline;padding:3px 9px;border-radius:999px;background:var(--fill);font-size:12px}.sk .pl b{color:var(--accent)}' +
    '.sk .row{display:flex;gap:6px;flex-wrap:wrap;margin:6px 0 4px}.sk .chip{padding:4px 9px;border-radius:10px;background:var(--fill);font-size:12px}.sk .chip.dim{color:var(--ink-3)}.sk .chip b{color:var(--accent);font-weight:700}' +
    '.sk .h{font-weight:600;margin:12px 0 5px}.sk .er{display:flex;gap:8px;margin:5px 0}.sk .er i{flex:0 0 8px;height:8px;margin-top:6px;border-radius:50%;background:#d9485f}.sk .er.ok i{background:var(--ok)}.sk .er b{font-weight:600;margin-right:6px}.sk .er span{color:var(--ink-2)}' +
    '.sk .st{display:flex;gap:9px;margin:4px 0;align-items:baseline}.sk .st em{font-style:normal;flex:0 0 20px;height:20px;border-radius:50%;background:var(--accent);color:#fff;font-size:11px;font-weight:700;display:grid;place-items:center}.sk .st.wait span{color:var(--ink-3)}</style>' +
    `<div class="sk"><div class="card"><div class="top"><span class="orb"></span><div><div class="t">${esc(T(`Кандидат в скилл: ${c.label}`, `Skill candidate: ${c.label}`))}</div>` +
    `<div class="sub">${esc(T(`Повторилось ${timesRu(n)}${c.places > 1 ? ` в ${c.places} проектах` : ''}`, `Repeated ${n} times${c.places > 1 ? ` in ${c.places} projects` : ''}`))}</div></div></div>` +
    `<div class="pls">${places}</div><div class="row">${chips}${more}</div>` +
    `<div class="h">${esc(T('Где я ошибался без скилла', 'Where I went wrong without a skill'))}</div>${errs}` +
    `<div class="h">${esc(T('Черновик скилла', 'Skill draft'))}</div>${draft}</div></div>`
  );
}

/** Шаги черновика из текста SKILL.md: нумерованные пункты (до шести), иначе — пункты списка. */
export function draftSteps(md) {
  const lines = String(md ?? '').split('\n');
  const num = lines.map((l) => /^\s*\d+[.)]\s+(.+)/.exec(l)?.[1]).filter(Boolean);
  const list = num.length ? num : lines.map((l) => /^\s*[-*]\s+(.+)/.exec(l)?.[1]).filter(Boolean);
  return list.map((s) => clip(s.replace(/\*\*|`/g, '').replace(/\s+/g, ' ').trim(), 200)).slice(0, 6);
}
const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1).replace(/\s+\S*$/, '')}…` : s);
/** Ошибки из черновика: пункты раздела «Частые ошибки» (или «Где я ошибался»): «- **Задача** — что пошло не так». */
export function draftMistakes(md) {
  const out = [];
  let on = false;
  for (const l of String(md ?? '').split('\n')) {
    if (/^#+\s/.test(l)) {
      on = /ошиб|mistake|pitfall/i.test(l);
      continue;
    }
    const m = on && /^\s*[-*]\s+(.+)/.exec(l);
    if (!m) continue;
    const t = m[1].trim();
    const b = /^\*\*(.+?)\*\*\s*[—:-]?\s*(.*)$/.exec(t);
    out.push(b ? { title: b[1], text: clip(b[2], 160) } : { title: '', text: clip(t.replace(/\*\*|`/g, ''), 200) });
  }
  return out.slice(0, 3);
}

/** Задачи по ключам «место/id» — те, что запомнены у кандидата. */
export const tasksByKeys = (places, keys) => {
  const want = new Set(keys);
  return loadTasks(places).filter((x) => want.has(memberKey(x)));
};

/* ───────────── готовое в сети (пузырь skill-web-first, 11.12.2026) ─────────────
 * До своего скилла — поиск готового: GitHub (без ключей: gh, если вошёл, иначе открытый адрес) и маркетплейсы плагинов,
 * которые Claude Code уже скачал в ~/.claude/plugins/marketplaces. Ищет программа, а не Claude: лишние шаги Claude стоят лимитов.
 * Проба без сети: SCREEN_WEB_FAKE=<файл.json> ({ "github": [ответы по очереди] }) или SCREEN_WEB_FAKE=fail. */
/** Готовое лучше своего: звёзд не меньше и обновлялось не позже. */
export const READY_STARS = 500;
export const READY_FRESH_DAYS = 365;
const WEB_STOP = new Set('claude code skill skills agent agents plugin plugins with that this from into your the and for скилл скиллы своё свой кандидат'.split(' '));
/** Слова поиска: английские из --web или имени черновика (watch-video → watch video), иначе слова названия. */
export const webWords = (s) => [...new Set(String(s ?? '').toLowerCase().split(/[^a-zа-яё0-9]+/i).filter((w) => w.length >= 3 && !WEB_STOP.has(w)))].slice(0, 4);
const hits = (words, text) => {
  const t = String(text ?? '').toLowerCase().split(/[^a-zа-яё0-9]+/i).filter(Boolean);
  return words.filter((w) => t.some((x) => sameWord(x, w))).length;
};
function ghSearch(q) {
  const fake = process.env.SCREEN_WEB_FAKE;
  if (fake === 'fail') throw new Error('сеть недоступна (проба)');
  if (fake) {
    const f = safe(fake, {});
    const n = (f.calls = (f.calls ?? 0) + 1);
    fs.writeFileSync(fake, JSON.stringify(f));
    const r = f.github?.[Math.min(n, f.github.length) - 1];
    if (!r || r.fail) throw new Error(r?.fail ?? 'нет ответа');
    return r;
  }
  const opt = { encoding: 'utf8', timeout: 15000, stdio: ['ignore', 'pipe', 'pipe'] };
  try {
    return JSON.parse(execFileSync('gh', ['api', '-X', 'GET', 'search/repositories', '-f', `q=${q}`, '-f', 'sort=stars', '-f', 'per_page=8'], opt));
  } catch {
    // gh нет или не вошёл — открытый адрес GitHub, без ключа (10 запросов в минуту)
    return JSON.parse(execFileSync('curl', ['-sfL', '--max-time', '15', '-H', 'Accept: application/vnd.github+json', `https://api.github.com/search/repositories?sort=stars&per_page=8&q=${encodeURIComponent(q)}`], opt));
  }
}
/** Плагины из маркетплейсов, которые Claude Code уже знает: читаются с диска, без сети. */
function marketFind(dir, words) {
  const out = [];
  let names = [];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return out;
  }
  for (const m of names) {
    const mk = safe(path.join(dir, m, '.claude-plugin', 'marketplace.json'), null);
    for (const p of mk?.plugins ?? []) {
      const n = hits(words, `${p.name} ${p.description}`);
      if (n && n >= (words.length <= 2 ? words.length : Math.ceil((words.length * 2) / 3))) out.push({ name: p.name, url: p.homepage ?? (typeof p.source === 'object' && p.source?.url) ?? null, about: String(p.description ?? '').slice(0, 160), where: m, install: `/plugin install ${p.name}@${mk.name ?? m}`, full: n === words.length, official: /official/.test(m) });
    }
  }
  return out.slice(0, 3);
}
/**
 * Поиск готового: { words, ok, error, items: [{ name, url, stars, pushed, about, where }], best }.
 * best — готовое, которое явно лучше своего: много звёзд и живое, или в официальном маркетплейсе по всем словам.
 */
export function searchReady(words, { home = process.env.HOME ?? '', now = Date.now() } = {}) {
  const res = { words, ok: true, error: null, items: [], best: null };
  if (!words.length) return { ...res, ok: false, error: 'не из чего составить запрос: дай слова --web "watch video"' };
  const seen = new Map();
  let failed = 0;
  const qs = [`${words.join(' ')} claude`, `${words.join(' ')} agent skill`];
  for (const q of qs) {
    try {
      for (const r of ghSearch(q).items ?? []) {
        if (seen.has(r.full_name) || /^awesome|awesome-|-list$/i.test(r.name) || !hits(words, `${r.name} ${r.description}`)) continue;
        seen.set(r.full_name, { name: r.full_name, url: r.html_url, stars: r.stargazers_count ?? 0, pushed: r.pushed_at ?? null, about: String(r.description ?? '').slice(0, 160), where: 'GitHub', archived: !!r.archived });
      }
    } catch (e) {
      failed++;
      res.error = String(e.message ?? e).split('\n')[0].slice(0, 120);
    }
  }
  const git = [...seen.values()].sort((a, b) => b.stars - a.stars).slice(0, 4);
  const market = marketFind(path.join(home, '.claude', 'plugins', 'marketplaces'), words);
  res.items = [...git, ...market];
  res.ok = failed < qs.length;
  const fresh = (x) => x.pushed && now - +new Date(x.pushed) <= READY_FRESH_DAYS * DAY;
  res.best = git.find((x) => x.stars >= READY_STARS && fresh(x) && !x.archived) ?? market.find((x) => x.official && x.full) ?? null;
  return res;
}
const day = (s) => (s ? new Date(s).toISOString().slice(0, 10).split('-').reverse().join('.') : null);
const stars = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
/** Часть отчёта «Готовое в сети»: ссылки, звёзды, свежесть, что умеет; не нашлось или поиск не удался — так и сказано. */
export function readyText(res, T) {
  const q = `«${res.words.join(' ')}»`;
  if (!res.ok) return T(`**Поиск не удался:** ${res.error}.\n\nПузырь заведён и без него. Повторить: \`screen skills web <пузырь>\`.`, `**The search failed:** ${res.error}.\n\nThe bubble is made anyway. Retry: \`screen skills web <bubble>\`.`);
  if (!res.items.length) return T(`Готового не нашлось: искал ${q} на GitHub и в маркетплейсах плагинов.`, `Nothing ready found: searched ${q} on GitHub and in plugin marketplaces.`);
  const line = (x) =>
    `- **[${x.name}](${x.url ?? '#'})**${x === res.best ? T(' — лучший', ' — the best') : ''}\n  ${[x.stars != null ? `★ ${stars(x.stars)}` : null, x.pushed ? T(`обновлён ${day(x.pushed)}`, `updated ${day(x.pushed)}`) : null, x.where === 'GitHub' ? null : T(`маркетплейс ${x.where}: ${x.install}`, `marketplace ${x.where}: ${x.install}`)].filter(Boolean).join(', ')}\n  ${x.about || T('без описания', 'no description')}`;
  return `${T(`Искал ${q}.`, `Searched ${q}.`)}${res.error ? T(` Часть поиска не удалась: ${res.error}.`, ` Part of the search failed: ${res.error}.`) : ''}\n\n${res.items.map(line).join('\n')}`;
}
