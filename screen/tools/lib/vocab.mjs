/**
 * Словарь данных: статусы, виды, темы и цвета, блоки и формы отчёта, шаблоны, категории.
 * Часть screen.mjs (разрезан 20.12.2026, шаг 6 главного ремонта): точка входа — screen/tools/screen.mjs.
 */
import path from 'node:path';
import { F } from './paths.mjs';
import { read, Ts } from './core.mjs';
import { allBubbles, listFiles } from './graph.mjs';

const STATUS = ['idea', 'new', 'working', 'waiting', 'done', 'blocked'];
const STATUS_RU = { idea: 'идея (страница «Идеи»)', new: 'новая', working: 'в работе', waiting: 'ждёт пользователя', done: 'готово', blocked: 'нужно действие пользователя' };
/** Те же статусы для подсказок на английском экране. */
const STATUS_EN = { idea: 'idea (the Ideas page)', new: 'new', working: 'in progress', waiting: 'waiting for the user', done: 'done', blocked: 'blocked' };
// depends — «ждёт»: держит очередь. continues — «продолжение»: от новой задачи к той, из которой она выросла.
// part и related — старые виды: ничего не делали. В проекте с темами их нет (screen topic init переводит их в continues).
const KINDS = ['depends', 'continues', 'part', 'related'];
const OLD_KINDS = ['part', 'related'];
/** Темы проекта заведены: пузыри делятся по теме (о чём задача), а не по виду работы. */
const hasTopics = (g) => Array.isArray(g.topics) && g.topics.length > 0;
const topicList = (g) => g.topics.map((t) => `${t.id} «${t.title}»`).join(', ');
// Оттенки тем. Жёлто-оливковая полоса (58–125) на экране выглядит грязно, поэтому её не даём.
const TOPIC_HUES = [266, 345, 178, 302, 208, 140, 236, 22, 50];
// Грязными на экране выходят оранжево-оливковый (60–79) и оливковый (93–117): их сдвигаем к оранжевому 55 и салатовому 120.
// Чистый золотой (80–92) и салатовый (118+) пропускаем — пользователь выбрал набор с золотым (решение 181).
const cleanHue = (h) => (h > 59 && h < 80 ? 55 : h > 92 && h < 118 ? 120 : Math.round(h));
const freeHue = (g) => TOPIC_HUES.find((h) => !(g.topics ?? []).some((t) => t.hue === h)) ?? cleanHue(((g.topics ?? []).length * 47) % 360);
const BLOCKS = ['text', 'answer', 'compare', 'pano', 'gallery', 'video', 'audio', 'timeline', 'diagram', 'table', 'stats', 'chart', 'sources', 'files', 'diff', 'wasnow', 'checklist', 'needs', 'persona', 'art', 'tune', 'play', 'live', 'piece', 'projects'];
const FORMS = ['visual', 'process', 'choice', 'research', 'fix', 'numbers', 'answer', 'summary'];
// Шаблон каждой формы (решение 327): во всех проектах отчёт одной формы раскладывается одинаково.
// lead — часть, с которой отчёт начинается; need — без неё новый отчёт этой формы не записывается (её может дать только Claude);
// more — части, которые программа сама уводит в «Подробнее». Порядок и «на виду» программа раскладывает сама, без отказов.
// Рисунок кодом (art, piece, play) встаёт первым в любой форме, кроме ответа и цифр (там главное само рисунок): правило 4 и
// проверка «готово» требуют рисунок, а шаблон ставил первой таблицу или было/стало — и отчёт спорил сам с собой (пузырь patch-hunt).
const TEMPLATES = {
  // projects — живой список моих проектов с Экраном (пузырь projects-widget): сама вещь, как кусок Экрана
  visual: { lead: ['compare', 'pano', 'gallery', 'video', 'image', 'art', 'piece', 'play', 'projects'], more: ['files', 'diff'] },
  process: { lead: ['art', 'piece', 'play', 'timeline', 'diagram'], more: ['files'] },
  // выбор — таблица вариантов или вопрос с кнопками; программа сама пишет такие отчёты и без них (черновик кандидата в скилл) — не отказываем
  choice: { lead: ['art', 'piece', 'play', 'table'], more: [] },
  research: { lead: ['art', 'piece', 'play', 'text'], need: ['sources'], more: ['sources', 'files'] },
  fix: { lead: ['art', 'piece', 'play', 'wasnow'], need: ['wasnow'], more: ['diff', 'files'] },
  numbers: { lead: ['chart', 'stats'], more: ['files'] },
  answer: { lead: ['answer'], more: [] },
  summary: { lead: ['gallery', 'video', 'compare', 'pano', 'art', 'piece', 'play', 'stats'], more: ['timeline', 'files', 'diff'] },
};
// форма по частям отчёта: когда Claude её не назвал или назвал не ту (отказ стоит целого шага)
const formOf = (blocks) => {
  const has = (...t) => (blocks ?? []).some((b) => t.includes(b.type));
  if (has('answer')) return 'answer';
  if (has('wasnow')) return 'fix';
  if (has('sources')) return 'research';
  if ((blocks ?? []).some((b) => b.type === 'table' && (b.pick != null || b.verdict))) return 'choice';
  if (has('compare', 'pano', 'gallery', 'video', 'image')) return 'visual';
  if (has('chart', 'stats')) return 'numbers';
  if (has('timeline', 'diagram')) return 'process';
  return null;
};
// раскладка по шаблону: первой — главная часть формы, потом остальное, «Подробнее», проверка, вопрос; сноска — за своей частью
function layoutByTemplate(r) {
  const tpl = TEMPLATES[r.form];
  if (!tpl || !Array.isArray(r.blocks)) return;
  for (const b of r.blocks) if (b.role == null && tpl.more.includes(b.type)) b.role = 'more';
  const top = r.blocks.filter((b) => !b.under);
  // главная часть — по порядку шаблона (рисунок раньше таблицы), а не первая попавшаяся в файле
  const lead = tpl.lead.map((t) => top.find((b) => b.type === t && b.role !== 'more')).find(Boolean);
  const rank = (b) => (b === lead ? 0 : b.type === 'needs' ? 4 : b.type === 'checklist' ? 3 : b.role === 'more' ? 2 : 1);
  const order = top.map((b, i) => [b, i]).sort((a, z) => rank(a[0]) - rank(z[0]) || a[1] - z[1]).map((x) => x[0]);
  const out = [];
  for (const b of order) out.push(b, ...r.blocks.filter((x) => x.under === b.id));
  for (const b of r.blocks) if (!out.includes(b)) out.push(b);
  r.blocks = out;
}
// Шаблоны учатся (решение 327): обход отчётов замечает форму, которой нет среди шаблонов, и шаблон, с которым задачи чаще возвращают.
// days — сколько дней назад смотреть. Возврат — пользователь снял «готово» (история: from done, by user).
function templateHints(g, days = 60) {
  const since = Date.now() - days * 864e5;
  const byId = new Map(allBubbles(g).map((b) => [b.id, b]));
  const odd = new Map();
  const per = {};
  for (const f of listFiles(F.reports)) {
    const r = read(f, null);
    if (!r || !TEMPLATES[r.form] || !(+new Date(r.updatedAt ?? 0) >= since)) continue;
    const b = byId.get(r.bubbleId ?? path.basename(f, '.json'));
    if (!b) continue;
    const first = (r.blocks ?? []).find((x) => !x.under && x.role !== 'more' && !['needs', 'checklist'].includes(x.type))?.type;
    if (!first) continue;
    const back = (b.history ?? []).some((h) => h.type === 'status' && h.from === 'done' && h.by === 'user' && h.to !== 'done');
    const p = (per[r.form] ??= { all: 0, back: 0, okFirst: {} });
    p.all++;
    if (back) p.back++;
    else if (b.status === 'done') p.okFirst[first] = (p.okFirst[first] ?? 0) + 1;
    if (!Object.values(TEMPLATES).some((t) => t.lead.includes(first) || t.more.includes(first))) odd.set(first, [...(odd.get(first) ?? []), b.id]);
  }
  const out = [];
  for (const [type, ids] of odd)
    if (ids.length >= 3) out.push({ kind: 'new', type, ids, text: Ts(`отчёты ${ids.length} раз начинаются с «${type}» — такой формы в шаблонах нет (${ids.slice(0, 3).join(', ')}). Завести шаблон?`, `reports start with "${type}" ${ids.length} times — no template has this form (${ids.slice(0, 3).join(', ')}). Add a template?`) });
  for (const [form, p] of Object.entries(per)) {
    const best = Object.entries(p.okFirst).sort((a, z) => z[1] - a[1])[0];
    if (p.all >= 5 && p.back / p.all >= 0.3 && best && best[0] !== TEMPLATES[form].lead[0] && best[1] >= 3)
      out.push({ kind: 'better', form, type: best[0], text: Ts(`форма ${form}: ${p.back} из ${p.all} задач пользователь вернул; принятые чаще начинаются с «${best[0]}» (${best[1]}) — поставить её первой в шаблоне?`, `form ${form}: the user returned ${p.back} of ${p.all} tasks; accepted ones mostly start with "${best[0]}" (${best[1]}) — put it first in the template?`) });
  }
  return out;
}

/* ───────────── первый запуск и обучение ───────────── */

/** Темы нового экрана. Подходят почти любому проекту; переименовать — screen category rename. */
const DEFAULT_CATEGORIES = [
  { id: 'build', title: 'Разработка', titleEn: 'Build', hue: 266, sub: ['Фича', 'Баг', 'Рефакторинг', 'Данные и схема', 'Инфраструктура'], subEn: ['Feature', 'Bug', 'Refactoring', 'Data and schema', 'Infrastructure'] },
  { id: 'design', title: 'Дизайн и визуал', titleEn: 'Design', hue: 345, sub: ['Интерфейс', 'Визуальный стиль', 'Моушен', 'Картинки и видео'], subEn: ['Interface', 'Visual style', 'Motion', 'Pictures and video'] },
  { id: 'research', title: 'Ресёрч', titleEn: 'Research', hue: 178, sub: ['Обзор источников', 'Сравнение', 'Проверка фактов'], subEn: ['Source review', 'Comparison', 'Fact check'] },
  { id: 'writing', title: 'Тексты', titleEn: 'Writing', hue: 50, sub: ['Написать', 'Переписать', 'Сократить', 'Перевести'], subEn: ['Write', 'Rewrite', 'Shorten', 'Translate'] },
  { id: 'analysis', title: 'Анализ и данные', titleEn: 'Analysis', hue: 208, sub: ['Цифры', 'Таблицы', 'Разбор'], subEn: ['Numbers', 'Tables', 'Breakdown'] },
  { id: 'product', title: 'Продукт', titleEn: 'Product', hue: 302, sub: ['Концепция', 'Брейншторм', 'Стратегия'], subEn: ['Concept', 'Brainstorm', 'Strategy'] },
  { id: 'ask', title: 'Вопросы', titleEn: 'Questions', hue: 236, sub: ['Объясни', 'Как сделать', 'Уточнение'], subEn: ['Explain', 'How to', 'Clarification'] },
  { id: 'ops', title: 'Процесс и память', titleEn: 'Process', hue: 140, sub: ['Протокол работы', 'Память', 'План', 'Настройка'], subEn: ['Workflow', 'Memory', 'Plan', 'Setup'] },
  { id: 'life', title: 'Личное', titleEn: 'Personal', hue: 22, sub: ['Советы', 'Учёба', 'Здоровье', 'Самовыражение'], subEn: ['Advice', 'Study', 'Health', 'Self-expression'] },
];
export {
  STATUS,
  STATUS_RU,
  STATUS_EN,
  KINDS,
  OLD_KINDS,
  hasTopics,
  topicList,
  TOPIC_HUES,
  cleanHue,
  freeHue,
  BLOCKS,
  FORMS,
  TEMPLATES,
  formOf,
  layoutByTemplate,
  templateHints,
  DEFAULT_CATEGORIES,
};
