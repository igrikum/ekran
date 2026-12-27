/**
 * Защита данных Экрана. Одним модулем пользуются и команды (screen.mjs), и сервер экрана (server/screen-plugin.ts).
 *
 *  • страж версии  — программа не пишет в данные, которые новее её самой;
 *  • замок         — две записи одновременно (кнопка на экране и команда Claude) не затирают друг друга;
 *  • копии         — перед записью делается снимок данных; вернуть можно любой: screen restore-backup <метка>.
 *
 * Замок лежит РЯДОМ с папкой данных, а не внутри: экран следит за папкой данных и не должен дёргаться от него.
 * Копии лежат в домашней папке (~/.ekran/backups), вне папки программы: случайное удаление папки Экрана
 * или «git clean» не унесут данные вместе с копиями.
 * Подсмотрено у beads (страж версии схемы, backup, инструкции восстановления).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

/**
 * Версия схемы данных, которую понимает эта программа. Программа старше данных писать в них отказывается (guardVersion).
 * Номер поднимается, когда в данных появляется то, чего прежние версии не знают:
 *   1 — до выпуска 28;
 *   2 — с выпуска 29: новые части отчёта (play, live, audio), напоминания и сроки, шаги целей, правила с подтверждением.
 * Все 28 выпусков номер стоял на единице, и после отката (update --back) старая программа не говорила «данные новее меня»,
 * а находила в здоровых данных десятки «ошибок» (обзор 30.11: v22 — 73, v8 — 332). Новый тип части или поле — поднимай номер.
 */
export const SCHEMA = 2;
/** Проставить номер версии в граф перед записью: данные, записанные этой программой, не старше её. */
export const stampSchema = (g) => {
  if (g && typeof g === 'object' && Array.isArray(g.bubbles)) g.version = Math.max(Number(g.version) || 1, SCHEMA);
  return g;
};

const oldBackupRoot = (data) => path.join(path.dirname(data), '.backups', path.basename(data));
/**
 * Папка копий: в домашней папке. Раньше её имя считалось из полного пути к данным, и после переименования
 * или переноса папки программа говорила «копий пока нет», хотя они лежали рядом под старым именем.
 * Теперь имя папки копий записано в самих данных (attached.id.json) и переезжает вместе с ними:
 *  — данные переименовали или перенесли (прежнего места больше нет) — копии те же;
 *  — данные скопировали (прежнее место цело и помнит те же копии) — у копии своя папка копий:
 *    пробная копия не должна ни видеть, ни прореживать копии настоящего экрана.
 * Первый раз запоминается та папка, что уже была по пути: старые копии остаются на месте.
 */
const idFile = (data) => path.join(data, 'attached.id.json');
const safeDir = (v) => typeof v === 'string' && /^[^/\\]+$/.test(v) && v !== '.' && v !== '..';
const remember = (abs, dir) => {
  try {
    if (!fs.existsSync(abs)) return;
    const tmp = `${idFile(abs)}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ dir, at: abs }, null, 2));
    fs.renameSync(tmp, idFile(abs));
  } catch {
    /* папка только для чтения — копии найдутся по пути, как раньше */
  }
};
const inTmp = (p) => /^(\/private)?\/(tmp|var\/folders)\//.test(p) || p.startsWith(path.resolve(os.tmpdir()) + path.sep);
export const backupRoot = (data) => {
  const abs = path.resolve(data);
  // Только полный путь: «SCREEN_BACKUPS=0» (кто-то хотел выключить копии) клал их в папку «0» внутри программы,
  // и выпуск стоял на «незаписанных правках» (13.12.2026). Копии не выключаются — неполный путь значит обычное место.
  const env = process.env.SCREEN_BACKUPS;
  // Копия данных для пробы живёт во временной папке — её снимки лежат там же и уходят вместе с ней.
  // Раньше каждая проба оставляла снимки в домашней папке навсегда: за пять недель 124 папки (решение 380).
  const base = env && path.isAbsolute(env) ? env : inTmp(abs) && !inTmp(os.homedir()) ? path.join(path.dirname(abs), '.ekran-backups') : path.join(os.homedir(), '.ekran', 'backups');
  const byPath = `${path.basename(abs)}-${crypto.createHash('sha1').update(abs).digest('hex').slice(0, 8)}`;
  let known = null;
  try {
    known = JSON.parse(fs.readFileSync(idFile(abs), 'utf8'));
  } catch {
    /* ещё не запоминали */
  }
  if (known && safeDir(known.dir)) {
    if (known.at === abs) return path.join(base, known.dir);
    let twin = false;
    try {
      twin = typeof known.at === 'string' && JSON.parse(fs.readFileSync(idFile(known.at), 'utf8')).dir === known.dir;
    } catch {
      /* прежнего места нет — значит, папку перенесли */
    }
    const dir = twin ? byPath : known.dir;
    remember(abs, dir);
    return path.join(base, dir);
  }
  remember(abs, byPath);
  return path.join(base, byPath);
};
const lockFile = (data) => path.join(path.dirname(data), '.locks', `${path.basename(data)}.lock`);

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const readJson = (file, fallback) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
};
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
};

/* ───────────── страж версии ───────────── */

export function dataVersion(data) {
  const g = readJson(path.join(data, 'graph.json'), null);
  return g ? (typeof g.version === 'number' ? g.version : 1) : null;
}

/** Бросает ошибку, если данные записаны более новой программой. */
export function guardVersion(data) {
  const v = dataVersion(data);
  if (v != null && v > SCHEMA) throw new Error(`данные версии ${v}, а программа понимает только версию ${SCHEMA}. Запись остановлена, данные не тронуты. Обнови Экран или верни копию: screen backups`);
  return v;
}

/* ───────────── замок ───────────── */

/**
 * Занять данные на время записи. Возвращает функцию, которая отпускает замок.
 *
 * Замок считается брошенным, только если процесс-владелец умер (или файл не читается дольше двух секунд).
 * У живого процесса замок по возрасту не отнимается: лучше подождать и отказать, чем дать писать двоим.
 * Брошенный замок ломается под вторым, коротким замком-папкой, с повторной проверкой: иначе двое,
 * увидев один и тот же брошенный замок, могли бы снять уже новый замок соседа.
 */
export function acquire(data, who = 'screen', waitMs = 5000) {
  const file = lockFile(data);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const deadline = Date.now() + waitMs;
  const breaker = `${file}.break`;
  for (;;) {
    try {
      // Замок должен появиться сразу с содержимым: пишем во временный файл и ставим его жёсткой ссылкой —
      // ссылка либо создаётся целиком, либо отказывает, если замок уже есть.
      const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ pid: process.pid, who, at: new Date().toISOString() }));
      try {
        fs.linkSync(tmp, file);
      } finally {
        fs.rmSync(tmp, { force: true });
      }
      let released = false;
      return () => {
        if (released) return;
        released = true;
        const cur = readJson(file, null);
        if (cur?.pid === process.pid) fs.rmSync(file, { force: true });
      };
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      const cur = readJson(file, null);
      let age = Infinity;
      try {
        age = Date.now() - fs.statSync(file).mtimeMs;
      } catch {
        continue; // замок исчез, пока смотрели — пробуем снова
      }
      // Замок брошен, если его хозяин умер. Но номер умершего процесса может достаться чужой живой программе —
      // тогда замок выглядел бы занятым вечно. Запись длится доли секунды, поэтому замок старше минуты считаем брошенным в любом случае.
      const stale = cur ? !alive(cur.pid) || age > 60000 : age > 2000;
      if (stale) {
        try {
          fs.mkdirSync(breaker); // ломать замок может только один
          try {
            const again = readJson(file, null);
            const still = again ? !alive(again.pid) || age > 60000 : true;
            if (still && (again?.pid ?? null) === (cur?.pid ?? null) && (again?.at ?? null) === (cur?.at ?? null)) fs.rmSync(file, { force: true });
          } finally {
            fs.rmdirSync(breaker);
          }
        } catch (err) {
          if (err.code !== 'EEXIST') throw err;
          // кто-то уже ломает; папка-ломатель от упавшего процесса снимается через пять секунд
          try {
            if (Date.now() - fs.statSync(breaker).mtimeMs > 5000) fs.rmdirSync(breaker);
          } catch {
            /* уже убрана */
          }
        }
        if (Date.now() > deadline) throw new Error('не удаётся снять брошенный замок записи. Повтори через пару секунд');
        sleep(15);
        continue;
      }
      if (Date.now() > deadline) throw new Error(`данные заняты другой записью (${cur?.who ?? '?'}, ${Math.round(age / 1000)} с). Повтори через пару секунд`);
      sleep(40);
    }
  }
}

/**
 * То же, что acquire, но ждёт, не останавливая программу: для сервера экрана. Обычный acquire ждёт «стоя» —
 * пока команда Claude держала замок, экран замирал целиком до пяти секунд (ночная проверка 27.11).
 * Здесь между попытками сервер продолжает отдавать страницы и картинки.
 */
export async function acquireAsync(data, who = 'screen', waitMs = 5000) {
  const deadline = Date.now() + waitMs;
  for (;;) {
    try {
      return acquire(data, who, -1);
    } catch (e) {
      if (e?.code) throw e; // настоящая ошибка диска, а не «занято»
      if (Date.now() > deadline) throw e;
      await new Promise((r) => setTimeout(r, 30));
    }
  }
}

/**
 * Номер для нового сообщения. Раньше брался «наибольший из файлов + 1»: удалил последнее сообщение — его номер доставался
 * следующему, и отмена на экране стирала уже новое, а сторож молчал о повторной просьбе (обзор 30.11).
 * Теперь номер помнится отдельно и назад не возвращается.
 */
export function nextMessageNumber(data) {
  const file = path.join(data, 'attached.seq.json');
  let seq = 0;
  try {
    seq = Number(JSON.parse(fs.readFileSync(file, 'utf8')).messages) || 0;
  } catch {
    seq = 0;
  }
  let top = 0;
  try {
    for (const name of fs.readdirSync(path.join(data, 'messages'))) {
      const m = /^m-(\d+)\.json$/.exec(name);
      if (m) top = Math.max(top, parseInt(m[1], 10));
    }
  } catch {
    top = 0;
  }
  const next = Math.max(seq, top) + 1;
  try {
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ messages: next }));
    fs.renameSync(tmp, file);
  } catch {
    /* не записалось — номер всё равно больше всех имеющихся */
  }
  return next;
}

export function lockInfo(data) {
  const file = lockFile(data);
  if (!fs.existsSync(file)) return null;
  const cur = readJson(file, null);
  return cur ? { ...cur, alive: alive(cur.pid), ageMs: Date.now() - fs.statSync(file).mtimeMs } : { broken: true };
}

/* ───────────── копии ───────────── */

const SETS = ['messages', 'reports'];
/** Не данные, а сведения о подключении к проекту: в копию не идут и возвратом не затираются. */
const skip = (f) => f.startsWith('attached');
const stampNow = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
};
const stampTime = (stamp) => {
  const m = /^(\d{4})-(\d\d)-(\d\d)_(\d\d)-(\d\d)-(\d\d)/.exec(stamp);
  return m ? +new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : 0;
};
const jsonIn = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.json') && fs.statSync(path.join(dir, f)).isFile()) : []);

/** Копии, сделанные до переезда в домашнюю папку, переносятся туда один раз. */
function adoptOldBackups(data) {
  const old = oldBackupRoot(data);
  const root = backupRoot(data);
  if (!fs.existsSync(old) || path.resolve(old) === path.resolve(root)) return;
  fs.mkdirSync(root, { recursive: true });
  for (const name of fs.readdirSync(old)) {
    const to = path.join(root, name);
    if (fs.existsSync(to)) continue;
    try {
      fs.renameSync(path.join(old, name), to);
    } catch {
      fs.cpSync(path.join(old, name), to, { recursive: true });
      fs.rmSync(path.join(old, name), { recursive: true, force: true });
    }
  }
  try {
    fs.rmdirSync(old);
    fs.rmdirSync(path.dirname(old));
  } catch {
    /* там есть что-то ещё — не трогаем */
  }
}

export function listBackups(data) {
  adoptOldBackups(data);
  const root = backupRoot(data);
  if (!fs.existsSync(root)) return [];
  return fs
    .readdirSync(root)
    .filter((s) => stampTime(s) && fs.existsSync(path.join(root, s, 'meta.json')))
    .sort()
    .map((stamp) => {
      const meta = readJson(path.join(root, stamp, 'meta.json'), {});
      // возраст считаем по точному времени из снимка, а не по метке в местном времени: перевод часов его не сбивает
      return { stamp, ...meta, time: Date.parse(meta.at ?? '') || stampTime(stamp) };
    });
}

const hasData = (data) => jsonIn(data).some((f) => !skip(f)) || SETS.some((set) => jsonIn(path.join(data, set)).length > 0);

/**
 * Снимок данных (без медиа: картинки большие и не переписываются).
 * Без force снимок делается не чаще раза в minGapMs — иначе каждая команда плодила бы папку.
 * Возвращает метку снимка или null, если свежий снимок уже есть или снимать нечего.
 */
export function snapshot(data, { force = false, minGapMs = 10 * 60 * 1000, reason = '' } = {}) {
  // обычный снимок — только когда есть граф; принудительный (перед возвратом, вручную) снимает всё, что есть
  if (!(force ? hasData(data) : fs.existsSync(path.join(data, 'graph.json')))) return null;
  // Копию с испорченных данных не снимаем: она вытеснила бы хорошую. Принудительный снимок (перед возвратом копии) берёт всё как есть.
  if (!force) {
    for (const f of ['graph.json', 'comments.json']) {
      const file = path.join(data, f);
      if (!fs.existsSync(file)) continue;
      try {
        JSON.parse(fs.readFileSync(file, 'utf8'));
      } catch {
        return null;
      }
    }
  }
  const all = listBackups(data);
  const last = all[all.length - 1];
  const gap = last ? Date.now() - last.time : Infinity;
  if (!force && gap >= 0 && gap < minGapMs) return null;
  const root = backupRoot(data);
  let stamp = stampNow();
  for (let i = 2; fs.existsSync(path.join(root, stamp)); i++) stamp = `${stampNow()}-${i}`;
  const tmp = path.join(root, `.tmp-${process.pid}-${Date.now()}`);
  fs.mkdirSync(tmp, { recursive: true });
  let files = 0;
  for (const f of jsonIn(data)) {
    if (skip(f)) continue;
    fs.copyFileSync(path.join(data, f), path.join(tmp, f));
    files++;
  }
  for (const set of SETS) {
    const list = jsonIn(path.join(data, set));
    if (!list.length) continue;
    fs.mkdirSync(path.join(tmp, set), { recursive: true });
    for (const f of list) {
      fs.copyFileSync(path.join(data, set, f), path.join(tmp, set, f));
      files++;
    }
  }
  fs.writeFileSync(path.join(tmp, 'meta.json'), JSON.stringify({ at: new Date().toISOString(), reason, files, schema: dataVersion(data), manual: !!force, source: path.resolve(data) }, null, 2) + '\n');
  fs.renameSync(tmp, path.join(root, stamp)); // снимок появляется целиком или не появляется вовсе
  prune(data);
  return stamp;
}

/**
 * Старые снимки: за последние сутки храним все, дальше — по последнему за день в течение 30 дней.
 * Снимки, сделанные вручную или перед возвратом, не удаляются никогда.
 */
export function prune(data, now = Date.now()) {
  const root = backupRoot(data);
  const all = listBackups(data);
  const keep = new Set();
  const day = new Map();
  for (const b of all) {
    const age = now - b.time;
    if (b.manual || age < 24 * 3600e3) keep.add(b.stamp);
    else if (age < 30 * 24 * 3600e3) day.set(b.stamp.slice(0, 10), b.stamp); // последний за день перезапишет более ранние
  }
  for (const s of day.values()) keep.add(s);
  let removed = 0;
  for (const b of all) {
    if (keep.has(b.stamp)) continue;
    fs.rmSync(path.join(root, b.stamp), { recursive: true, force: true });
    removed++;
  }
  // недописанные снимки от упавших процессов
  if (fs.existsSync(root)) for (const f of fs.readdirSync(root)) if (f.startsWith('.tmp-') && now - fs.statSync(path.join(root, f)).mtimeMs > 60e3) fs.rmSync(path.join(root, f), { recursive: true, force: true });
  return removed;
}

/** Вернуть данные из снимка. Перед этим нынешнее состояние само сохраняется снимком — вернуть можно и его. */
export function restoreBackup(data, stamp) {
  const src = path.join(backupRoot(data), stamp);
  if (!fs.existsSync(path.join(src, 'meta.json'))) throw new Error(`снимка «${stamp}» нет. Список: screen backups`);
  const meta = readJson(path.join(src, 'meta.json'), {});
  if (typeof meta.schema === 'number' && meta.schema > SCHEMA) throw new Error(`снимок версии ${meta.schema}, а программа понимает только версию ${SCHEMA}`);
  const before = snapshot(data, { force: true, reason: `перед возвратом к ${stamp}` });
  // Страховка: если в данных что-то есть, а сохранить это не удалось, возврат не начинается — иначе он стёр бы несохранённое.
  if (!before && hasData(data)) throw new Error('не удалось сохранить нынешнее состояние перед возвратом — возврат отменён, данные не тронуты');
  for (const f of jsonIn(data)) if (!skip(f) && !fs.existsSync(path.join(src, f))) fs.rmSync(path.join(data, f));
  for (const f of jsonIn(src)) if (f !== 'meta.json' && !skip(f)) fs.copyFileSync(path.join(src, f), path.join(data, f));
  for (const set of SETS) {
    const dir = path.join(data, set);
    for (const f of jsonIn(dir)) fs.rmSync(path.join(dir, f));
    const list = jsonIn(path.join(src, set));
    if (list.length) fs.mkdirSync(dir, { recursive: true });
    for (const f of list) fs.copyFileSync(path.join(src, set, f), path.join(dir, f));
  }
  return { before, files: meta.files ?? 0 };
}

export function backupsSize(data) {
  const root = backupRoot(data);
  let bytes = 0;
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else bytes += fs.statSync(p).size;
    }
  };
  if (fs.existsSync(root)) walk(root);
  return bytes;
}
