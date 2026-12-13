/**
 * Напоминание само начинает чат (пузырь remind-starts-chat, из harness-study).
 * Напоминание Claude (`screen remind <id> … --claude`) живёт в Экране и будит открытый чат через сторожа.
 * Когда все чаты закрыты, будить некого. Тогда помогает приложение Claude: задача по расписанию
 * (инструмент create_scheduled_task) в срок сама начинает новый чат. Программа этот инструмент вызвать не может,
 * поэтому она только готовит всё для Claude: имя задачи, время, текст. Claude ставит задачу и сообщает
 * её имя (`screen remind <id> --app <имя>`). В срок новый чат зовёт `screen remind run <id> <имя>` и узнаёт,
 * браться ли за задачу.
 */
import path from 'node:path';
import crypto from 'node:crypto';

const pad = (n) => String(n).padStart(2, '0');

/** Местное время с поясом: 2026-12-19T10:00:00+02:00 — так его ждёт приложение Claude. */
export function isoLocal(d) {
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  const a = Math.abs(off);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${sign}${pad(Math.floor(a / 60))}:${pad(a % 60)}`;
}

/** Повтор Экрана (day / weekdays / week / month) — строка расписания приложения в местном времени. */
export function cronOf(d, every) {
  const m = d.getMinutes();
  const h = d.getHours();
  if (every === 'day') return `${m} ${h} * * *`;
  if (every === 'weekdays') return `${m} ${h} * * 1-5`;
  if (every === 'week') return `${m} ${h} * * ${d.getDay()}`;
  if (every === 'month') return `${m} ${h} ${d.getDate()} * *`;
  return null;
}

/** Имя задачи в приложении: одно на пузырь и экран, только латиница, цифры и дефис. */
export function taskIdOf(bubbleId, dataDir) {
  const h = crypto.createHash('md5').update(String(dataDir)).digest('hex').slice(0, 6);
  const id = String(bubbleId).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'task';
  return `ekran-${h}-${id}`;
}

const shq = (v) => `'${String(v).replace(/'/g, `'\\''`)}'`;

/**
 * Команда Экрана, которая сработает в новом чате, где бы он ни начался.
 * Плагин — `ekran` (путь к программе плагина меняется с каждым обновлением); иначе — полный путь к программе и данным.
 */
export function commandFor({ root, data, folder, script }) {
  const go = `cd ${shq(folder)} && `;
  if (/[\\/]\.claude[\\/]plugins[\\/]cache[\\/]/.test(root)) return { go, cmd: 'ekran' };
  const own = path.resolve(data) === path.resolve(root, 'screen', 'data');
  return { go, cmd: `${own ? '' : `SCREEN_DATA=${shq(data)} `}node ${shq(script)}` };
}

/** Всё для задачи в приложении: имя, время или расписание, название и текст, которым начнётся чат. */
export function appTaskFor(b, when, { root, data, folder, script, lang = 'ru' }) {
  const taskId = taskIdOf(b.id, data);
  const { go, cmd } = commandFor({ root, data, folder, script });
  const ru = lang !== 'en';
  const note = b.remind?.note ? ` — ${b.remind.note}` : '';
  const every = b.remind?.every;
  const cron = every ? cronOf(when, every) : null;
  const prompt = ru
    ? [
        `Напоминание Экрана Claude: вернуться к задаче «${b.title}» (${b.id})${note}.`,
        `Папка проекта: ${folder}. Работай в ней.`,
        `1. Выполни: ${go}${cmd} remind run ${b.id} ${taskId}`,
        '2. Ответ начинается с «ВОЗЬМИ» — выполни команды, которые он назовёт, и продолжай задачу по её отчёту и правилам CLAUDE.md этой папки.',
        '3. Ответ начинается с «НЕ НАДО» — ничего не делай и ответь одной строкой, почему.',
        `4. Команда не сработала — ответь одной строкой: «Напоминание: пора вернуться к задаче „${b.title}“», и больше ничего не делай.`,
      ].join('\n')
    : [
        `An Ekran reminder: come back to the task “${b.title}” (${b.id})${note}.`,
        `Project folder: ${folder}. Work in it.`,
        `1. Run: ${go}${cmd} remind run ${b.id} ${taskId}`,
        '2. The answer starts with "TAKE IT" — run the commands it names and carry on with the task from its report and the CLAUDE.md rules of that folder.',
        '3. The answer starts with "NOT NEEDED" — do nothing and say why in one line.',
        `4. The command failed — answer in one line: "Reminder: time to come back to the task “${b.title}”", and do nothing else.`,
      ].join('\n');
  return {
    taskId,
    ...(cron ? { cronExpression: cron } : { fireAt: isoLocal(when) }),
    title: ru ? `Экран: ${b.title}` : `Ekran: ${b.title}`,
    description: ru ? `Напоминание Экрана: вернуться к задаче ${b.id}` : `Ekran reminder: come back to task ${b.id}`,
    prompt,
    cmd,
    go,
  };
}
