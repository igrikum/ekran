/**
 * Памятки (пузырь superpowers-use, решение 330): четыре скилла плагина в `skills/`, переписанные под правила Экрана
 * из obra/superpowers (MIT). У Superpowers их помнит сам Claude под окрик «есть 1% — обязан»; здесь нужную памятку
 * подбирает Экран в начале задачи и пишет Claude одну строку — в разговор не грузится ничего лишнего.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** steps — сколько шагов у памятки: на пузыре видно «2/4». */
export const MEMOS = {
  'find-cause': { ru: 'поиск причины', en: 'find the cause', steps: 4 },
  'plan-steps': { ru: 'план по шагам', en: 'plan by steps', steps: 3 },
  'helper-per-step': { ru: 'помощник на шаг', en: 'a helper per step', steps: 5 },
  'check-before-done': { ru: 'проверка перед «готово»', en: 'check before done', steps: 4 },
};

// Слова поломки: по ним задача — «найти причину». Кириллица: \b в JS её не видит, поэтому граница — «не буква».
const BROKEN = /(^|[^а-яё])(слома|не работа|не проход|не прош|не гру|не сохран|пропал|(?<!по )ошибк|сбо[йяеи]|сбил|почин|баг|глюч|завис|пада[ею]т|вылета)|\b(bug|broken|crash|error|fails?|failing|not working|fix)\b/i;

/**
 * Какая памятка нужна задаче: поломка — поиск причины; большая задача (вес 3+) — план по шагам. Иначе — никакой.
 * Вопросы и замыслы (ask, product, idea) — не поломка, даже если в них есть «сломается»: их разбирают, а не чинят.
 */
export function memoFor(b) {
  const text = `${b?.title ?? ''} ${b?.summary ?? ''}`.toLowerCase();
  if (!['ask', 'product'].includes(b?.category) && b?.status !== 'idea' && BROKEN.test(text)) return 'find-cause';
  if ((b?.weight ?? 1) >= 3) return 'plan-steps';
  return null;
}

/** Где лежит памятка: в папке программы (она же корень плагина). */
export const memoFile = (name) => path.join(ROOT, 'skills', name, 'SKILL.md');
export const memoExists = (name) => Boolean(MEMOS[name]) && fs.existsSync(memoFile(name));

/** Одна строка для Claude: какая памятка и как отмечать шаг. */
export function memoLine(name, id, cmd, ru = true) {
  const m = MEMOS[name];
  const skill = `ekran:${name}`;
  const file = path.relative(process.cwd(), memoFile(name)) || memoFile(name);
  const step = `${cmd} memo ${id} --step N`;
  if (name === 'plan-steps')
    return ru
      ? `Памятка: ${m.ru} — большая задача, сначала план: скилл ${skill} (нет такого — прочитай ${file}). После «Одобрить» шаги веди помощниками — ekran:helper-per-step.`
      : `Memo: ${m.en} — a big task, plan first: skill ${skill} (missing — read ${file}). After «Approve», run the steps through helpers — ekran:helper-per-step.`;
  return ru
    ? `Памятка для этой задачи: ${m.ru} — открой скилл ${skill} (нет такого — прочитай ${file}) и иди по его шагам; шаг на пузыре: ${step}.`
    : `Memo for this task: ${m.en} — open skill ${skill} (missing — read ${file}) and follow its steps; the step on the bubble: ${step}.`;
}

// Слова-обещания вместо проверки (памятка check-before-done): с ними пункт «Что проверено» не считается сделанным.
const PROMISE = /(^|[^а-яё])(наверн|должн[оаы]? (бы )?работать|скорее всего|по идее)|\b(should work|should pass|probably)\b/i;
/** Первый сделанный пункт проверки, где вместо результата — обещание. */
export function promiseInChecklist(blocks) {
  for (const b of blocks ?? []) {
    if (b?.type !== 'checklist' || !/провер|verif|check/i.test(b.title ?? '')) continue;
    for (const i of b.items ?? []) if (i?.done && PROMISE.test(String(i.text ?? ''))) return String(i.text);
  }
  return null;
}
