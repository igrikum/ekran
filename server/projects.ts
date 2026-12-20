/* Мои проекты с Экраном (пузырь projects-widget): живой список для части отчёта `projects` и виджета.
   Читает только то, что уже лежит на этом компьютере: список подключённых экранов (~/.ekran/screens.json), закладку версии
   каждого (attached.pin.json в его папке данных) и полку выпусков (~/.ekran/releases). Ничего не пишет.
   Запущен ли экран проекта — короткий стук в его порт на этом компьютере. */
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

export type ProjectRow = {
  /** короткое имя экрана (папка данных): my-site, studio… */
  name: string;
  /** имя проекта, под которым его подключили */
  title: string;
  /** имя папки проекта — видно, если проект переименовали */
  folder: string;
  port: string | null;
  url: string | null;
  /** версия программы, на которой стоит экран проекта; null — работает прямо из рабочей папки Экрана */
  version: string | null;
  /** когда поставлена эта версия */
  at: string | null;
  /** экран проекта отвечает сейчас */
  running: boolean;
  /** проект на паузе (пузырь project-pause): его не обновляют, экран остаётся на своей версии; когда поставили паузу */
  paused: string | null;
  /** папки проекта больше нет — проект удалён, а в общем списке экранов он ещё записан (пузырь projects-widget, 17.12.2026) */
  gone: boolean;
  /** оценка послушности из десяти за 14 дней: её считает сам проект и кладёт в общую папку (пузырь obey-score); null — ещё не прислал */
  score: number | null;
};

export type ProjectsInfo = { latest: string | null; latestAt: string | null; projects: ProjectRow[]; at: string };

const readJson = (file: string): unknown => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
};

/** Стук в порт на этом компьютере: открылось за 400 мс — экран запущен. */
const alive = (port: string | null) =>
  new Promise<boolean>((resolve) => {
    const n = Number(port);
    if (!Number.isInteger(n) || n <= 0 || n > 65535) return resolve(false);
    const s = net.connect({ host: '127.0.0.1', port: n });
    const done = (ok: boolean) => {
      s.destroy();
      resolve(ok);
    };
    s.setTimeout(400, () => done(false));
    s.once('connect', () => done(true));
    s.once('error', () => done(false));
  });

/** Последняя версия на полке: папка vN с целым release.json и программой внутри. */
function latestOnShelf(releases: string): { version: string; at: string | null } | null {
  let best: { n: number; version: string; at: string | null } | null = null;
  let names: string[] = [];
  try {
    names = fs.readdirSync(releases);
  } catch {
    return null;
  }
  for (const d of names) {
    if (!/^v\d+$/.test(d)) continue;
    const r = readJson(path.join(releases, d, 'release.json')) as { version?: string; at?: string } | null;
    if (r?.version !== d || !fs.existsSync(path.join(releases, d, 'screen', 'tools', 'screen.mjs'))) continue;
    const n = Number(d.slice(1));
    if (!best || n > best.n) best = { n, version: d, at: typeof r.at === 'string' ? r.at : null };
  }
  return best && { version: best.version, at: best.at };
}

/** Проект удалён: нет ни его папки, ни папки данных экрана. Снятый командой detach из списка уходит сам — его здесь нет;
    а удалённую руками папку список не замечает, и раньше виджет молча её прятал. */
const isGone = (x: { data: string; project?: string }) => !fs.existsSync(x.data) && !(typeof x.project === 'string' && fs.existsSync(x.project));

/** Оценка послушности проекта: только число из общей папки (~/.ekran/obey), сообщений проекта никто не открывает. Старше 14 дней — уже не оценка. */
const scoreOf = (shared: string, data: string): number | null => {
  let real = path.resolve(data);
  try {
    real = fs.realpathSync(data);
  } catch {
    /* папки нет — оценки тоже */
  }
  const x = readJson(path.join(shared, 'obey', `${crypto.createHash('sha1').update(real).digest('hex').slice(0, 12)}.json`)) as { score?: unknown; at?: unknown } | null;
  return typeof x?.score === 'number' && typeof x.at === 'string' && Date.now() - +new Date(x.at) < 14 * 864e5 ? x.score : null;
};

export async function projectsInfo(home: string): Promise<ProjectsInfo> {
  const releases = process.env.SCREEN_RELEASES ? path.resolve(process.env.SCREEN_RELEASES) : path.join(home, 'releases');
  const reg = readJson(path.join(path.dirname(releases), 'screens.json'));
  const list = (Array.isArray(reg) ? reg : []).filter(
    (x): x is { name: string; title?: string; data: string; project?: string; port?: string | number; paused?: unknown } =>
      !!x && typeof x === 'object' && typeof x.name === 'string' && typeof x.data === 'string' && (fs.existsSync(path.join(x.data, 'attached.json')) || isGone(x)),
  );
  const projects = await Promise.all(
    list.map(async (x): Promise<ProjectRow> => {
      const gone = isGone(x);
      const pin = readJson(path.join(x.data, 'attached.pin.json')) as { version?: string; at?: string } | null;
      const port = gone ? null : x.port != null && String(x.port).trim() ? String(x.port).trim() : null;
      return {
        name: x.name,
        title: typeof x.title === 'string' && x.title.trim() ? x.title : x.name,
        folder: typeof x.project === 'string' ? path.basename(x.project) : '',
        port,
        url: port ? `http://localhost:${port}` : null,
        version: typeof pin?.version === 'string' ? pin.version : null,
        at: typeof pin?.at === 'string' ? pin.at : null,
        // на паузе в него и не стучим: им не пользуются
        running: x.paused || gone ? false : await alive(port),
        paused: x.paused ? (typeof x.paused === 'string' ? x.paused : 'yes') : null,
        gone,
        score: gone || x.paused ? null : scoreOf(path.dirname(releases), x.data),
      };
    }),
  );
  const top = latestOnShelf(releases);
  return { latest: top?.version ?? null, latestAt: top?.at ?? null, projects, at: new Date().toISOString() };
}
