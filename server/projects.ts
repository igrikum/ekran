/* Мои проекты с Экраном (пузырь projects-widget): живой список для части отчёта `projects` и виджета.
   Читает только то, что уже лежит на этом компьютере: список подключённых экранов (~/.ekran/screens.json), закладку версии
   каждого (attached.pin.json в его папке данных) и полку выпусков (~/.ekran/releases). Ничего не пишет.
   Запущен ли экран проекта — короткий стук в его порт на этом компьютере. */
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

export async function projectsInfo(home: string): Promise<ProjectsInfo> {
  const releases = process.env.SCREEN_RELEASES ? path.resolve(process.env.SCREEN_RELEASES) : path.join(home, 'releases');
  const reg = readJson(path.join(path.dirname(releases), 'screens.json'));
  const list = (Array.isArray(reg) ? reg : []).filter(
    (x): x is { name: string; title?: string; data: string; project?: string; port?: string | number; paused?: unknown } =>
      !!x && typeof x === 'object' && typeof x.name === 'string' && typeof x.data === 'string' && fs.existsSync(path.join(x.data, 'attached.json')),
  );
  const projects = await Promise.all(
    list.map(async (x): Promise<ProjectRow> => {
      const pin = readJson(path.join(x.data, 'attached.pin.json')) as { version?: string; at?: string } | null;
      const port = x.port != null && String(x.port).trim() ? String(x.port).trim() : null;
      return {
        name: x.name,
        title: typeof x.title === 'string' && x.title.trim() ? x.title : x.name,
        folder: typeof x.project === 'string' ? path.basename(x.project) : '',
        port,
        url: port ? `http://localhost:${port}` : null,
        version: typeof pin?.version === 'string' ? pin.version : null,
        at: typeof pin?.at === 'string' ? pin.at : null,
        // на паузе в него и не стучим: им не пользуются
        running: x.paused ? false : await alive(port),
        paused: x.paused ? (typeof x.paused === 'string' ? x.paused : 'yes') : null,
      };
    }),
  );
  const top = latestOnShelf(releases);
  return { latest: top?.version ?? null, latestAt: top?.at ?? null, projects, at: new Date().toISOString() };
}
