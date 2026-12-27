/**
 * Имена кадров (frame-names, 24.12.2026). Слова пользователя: «мне иногда проще сказать номер кадра… чем проговаривать, что я вижу на нем, какая секунда».
 * Имя кадра — его номер в ролике, с единицы: «кадр 148». Роликов в отчёте несколько — впереди номер ролика: «кадр 2-148».
 * Этот файл читают и плеер на экране, и команда screen frame: номер у них обязан совпадать.
 * @typedef {{ id?: string, type?: string, src?: string, items?: { src?: string }[], before?: { src?: string }, after?: { src?: string } }} AnyBlock
 */
const VIDEO = /\.(mp4|webm|mov|m4v)(\?|#|$)/i;

/** Ролики отчёта по порядку. Порядок — по имени части (b1, b2…), а не по месту: дописали часть сверху — прежние имена не сдвинулись.
 * @param {AnyBlock[] | undefined | null} blocks @returns {string[]} */
export function videosOf(blocks) {
  const num = (/** @type {AnyBlock} */ b) => Number(/^b(\d+)$/.exec(b?.id ?? '')?.[1] ?? 1e6);
  const out = /** @type {string[]} */ ([]);
  for (const b of [...(blocks ?? [])].sort((a, c) => num(a) - num(c))) {
    const list = b?.type === 'video' ? [b.src] : b?.type === 'gallery' || b?.type === 'compare' ? [...(Array.isArray(b.items) ? b.items : []), b.before, b.after].map((i) => i?.src) : [];
    for (const src of list) if (typeof src === 'string' && VIDEO.test(src) && !out.includes(src)) out.push(src);
  }
  return out;
}
/** Какой кадр виден на этой секунде: с единицы. @param {number} sec @param {number} fps */
export const frameAt = (sec, fps) => Math.floor(Math.max(0, sec) * fps + 0.01) + 1;
/** Секунда, на которой виден этот кадр: его середина, чтобы округление не увело на соседний. @param {number} n @param {number} fps */
export const frameTime = (n, fps) => (Math.max(1, n) - 0.5) / fps;

/* ── время с кадрами, как в Premiere (frame-timecode, 27.12.2026): 00:05:12 — минуты, секунды, кадр внутри секунды с нуля ── */
/** Сколько кадров в «секунде» счёта: у 23,976 — 24, у 29,97 — 30. */
const base = (/** @type {number} */ fps) => Math.max(1, Math.round(fps));
/** У 29,97 и 59,94 монтажные программы пропускают номера в начале каждой минуты, кроме десятой: иначе счёт отстаёт от часов. */
const skip = (/** @type {number} */ fps) => (Math.abs(fps - 30000 / 1001) < 0.005 ? 2 : Math.abs(fps - 60000 / 1001) < 0.005 ? 4 : 0);
const two = (/** @type {number} */ x, w = 2) => String(x).padStart(w, '0');
/** Время по счёту кадров: i — сколько кадров прошло от начала (у первого кадра 0). @param {number} i @param {number} fps */
export function timecode(i, fps) {
  const b = base(fps);
  const d = skip(fps);
  let k = Math.max(0, Math.floor(i));
  if (d) {
    const min = b * 60 - d;
    const ten = min * 10 + d;
    const rest = k % ten;
    k += 9 * d * Math.floor(k / ten) + (rest >= b * 60 ? d * (Math.floor((rest - b * 60) / min) + 1) : 0);
  }
  const s = Math.floor(k / b);
  const h = Math.floor(s / 3600);
  return `${h ? `${h}:` : ''}${two(Math.floor(s / 60) % 60)}:${two(s % 60)}:${two(k % b, b > 100 ? 3 : 2)}`;
}
/** Обратно: номер кадра (с единицы) по времени «5:12», «00:05:12», «1:02:05:12». Такого кадра в секунде нет — 0. @param {string} tc @param {number} fps */
export function frameOfTimecode(tc, fps) {
  const p = String(tc).split(/[:;]/).map(Number);
  const f = p.pop() ?? NaN;
  const [s = 0, m = 0, h = 0] = p.reverse();
  const b = base(fps);
  const d = skip(fps);
  if (![f, s, m, h].every(Number.isInteger) || f >= b || s > 59) return 0;
  const min = h * 60 + m;
  if (d && f < d && s === 0 && min % 10) return 0;
  return (min * 60 + s) * b + f - d * (min - Math.floor(min / 10)) + 1;
}
/** Как назвать кадр, который сказал человек: «2-148» или «2-00:05:12». @param {{ clip?: number | null, n?: number | null, tc?: string }} x */
export const saidName = (x) => `${x.clip ? `${x.clip}-` : ''}${x.tc ?? x.n}`;

/** Имена кадров, названные в тексте: «кадр 148», «на кадре 2-148», «ролик 2, кадр 148», «148-й кадр»; голосом выходит и «кадр 2 148». «Восемь кадров» — количество, не имя.
 * Время с кадрами («00:05:12» — ровно три или четыре части) — тоже имя кадра; номер по нему считают, когда известна частота ролика.
 * @param {string} text @returns {{ clip: number | null, n: number, tc?: string }[]} */
export function framesIn(text) {
  const out = /** @type {{ clip: number | null, n: number, tc?: string }[]} */ ([]);
  const add = (/** @type {string | undefined} */ c, /** @type {string} */ n) => {
    const x = { clip: c ? Number(c) : null, n: Number(n) };
    if (x.n > 0 && !out.some((y) => y.clip === x.clip && y.n === x.n)) out.push(x);
  };
  const raw = String(text ?? '');
  let s = raw;
  // «ролик 2, кадр 148», «во втором ролике» словами не разбираем: числительное голосом распознавание пишет цифрой
  const clip = (/** @type {number} */ at) => /(?:ролик|видео|video|clip)\p{L}{0,2}\s*(?:№|#)?\s*([1-9]\d?)[\s,.:]*(?:на\s+|и\s+)?$/iu.exec(s.slice(0, at))?.[1];
  for (const m of raw.matchAll(/(?<![\p{L}\d:.,\/-])(?:([1-9]\d?)[-–—])?((?:\d{1,2}:)?\d{1,2}:[0-5]\d[:;]\d{2,3})(?![\d:;]|[.,]\d)/gu)) {
    const tc = m[2].replace(';', ':');
    const c = m[1] ?? clip(m.index);
    if (!out.some((y) => y.tc === tc && y.clip === (c ? Number(c) : null))) out.push({ clip: c ? Number(c) : null, n: 0, tc });
    // дальше эти цифры не читаем: из «кадр 1:15:12» иначе вышел бы ещё и «кадр 1»
    s = s.replace(m[0], ' '.repeat(m[0].length));
  }
  for (const m of s.matchAll(/(?<!\p{L})(?:кадр(?!ов)\p{L}{0,2}|frames?)\s*(?:№|#|номер\s+|number\s+)?\s*(?:([1-9]\d?)(?:\s?[-–—:.]\s?|\s(?=\d{3}(?!\d))))?(\d{1,6})(?!\s*(?:сек|мин|fps|\/|%)|[\d:.,]\d)/giu)) add(m[1] ?? clip(m.index), m[2]);
  for (const m of s.matchAll(/(?<![\d.,:-])(?:(\d{1,2})[-–—])?(\d{1,6})(?:-?(?:й|м|ый|ой|ом|го|ого))?\s+кадр(?:е|у|ом)?(?!\p{L})/giu)) add(m[1], m[2]);
  return out;
}

/** Кадр, который человек обвёл красным (frame-marker): уходит двумя файлами подряд — с пометками и сразу за ним чистый.
 * Возвращает пары и остальные файлы. @param {unknown} files @returns {{ pairs: { marked: string, clean: string }[], rest: string[] }} */
export function markedPairs(files) {
  const list = (Array.isArray(files) ? files : []).map(String);
  const out = { pairs: /** @type {{ marked: string, clean: string }[]} */ ([]), rest: /** @type {string[]} */ ([]) };
  const is = (/** @type {string | undefined} */ f) => !!f && /-(?:пометки|marks)(?:-\d+)?\.png$/i.test(f.normalize('NFC'));
  for (let i = 0; i < list.length; i++) {
    const next = list[i + 1];
    if (is(list[i]) && next && !is(next) && /\.png$/i.test(next)) out.pairs.push({ marked: list[i], clean: list[++i] });
    else out.rest.push(list[i]);
  }
  return out;
}
