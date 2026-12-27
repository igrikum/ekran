/**
 * Данные приходят из файлов, а файл может оказаться испорченным: оборванная запись, ручная правка, ошибка программы.
 * Экран не должен падать от одного плохого поля. Здесь всё, что пришло, приводится к ожидаемому виду:
 * чего нет — становится пустым, что не того вида — отбрасывается. Сколько поправлено, видно в плашке сверху.
 */
import { STATUSES, type Snapshot } from './types';

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const arr = (v: unknown): any[] => (Array.isArray(v) ? v : []);
const str = (v: unknown, d = ''): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : d);
const opt = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

export function cleanSnapshot(raw: unknown): { data: Snapshot; fixed: number } {
  let fixed = 0;
  const keep = <T,>(list: any[], ok: (x: any) => boolean): T[] => {
    const out = list.filter(ok);
    fixed += list.length - out.length;
    return out as T[];
  };
  const d = isObj(raw) ? raw : {};

  let graph: any = isObj(d.graph) ? d.graph : null;
  if (graph) {
    if (!Array.isArray(graph.bubbles) || !Array.isArray(graph.links) || !Array.isArray(graph.categories)) fixed++;
    const bubbles = keep<any>(arr(graph.bubbles), (b) => isObj(b) && typeof b.id === 'string' && !!b.id).map((b: any) => {
      const status = (STATUSES as readonly string[]).includes(b.status) ? b.status : (fixed++, 'new');
      const history = keep<any>(arr(b.history), (e) => isObj(e) && typeof e.at === 'string');
      const weight = Number.isFinite(+b.weight) ? Math.min(5, Math.max(1, +b.weight)) : 3;
      return {
        ...b,
        title: str(b.title, b.id),
        summary: str(b.summary),
        category: str(b.category),
        topic: opt(b.topic),
        status,
        weight,
        needs: opt(b.needs),
        quote: opt(b.quote),
        sub: opt(b.sub),
        history,
        createdAt: str(b.createdAt, history[0]?.at ?? ''),
        updatedAt: str(b.updatedAt, str(b.createdAt, history[0]?.at ?? '')),
        archived: isObj(b.archived) && typeof b.archived.at === 'string' ? b.archived : undefined,
      };
    });
    graph = {
      ...graph,
      project: isObj(graph.project) ? { ...graph.project, name: str(graph.project.name) } : { name: '' },
      categories: keep<any>(arr(graph.categories), (c) => isObj(c) && typeof c.id === 'string').map((c: any) => ({ ...c, title: str(c.title, c.id), hue: Number.isFinite(+c.hue) ? +c.hue : 265, sub: arr(c.sub).filter((x) => typeof x === 'string') })),
      topics: keep<any>(arr(graph.topics), (c) => isObj(c) && typeof c.id === 'string' && !!c.id).map((c: any) => ({ ...c, title: str(c.title, c.id), hue: Number.isFinite(+c.hue) ? +c.hue : 265 })),
      bubbles,
      links: keep<any>(arr(graph.links), (l) => isObj(l) && typeof l.from === 'string' && typeof l.to === 'string'),
      focus: isObj(graph.focus) && typeof graph.focus.id === 'string' ? graph.focus : null,
      queue: arr(graph.queue).filter((x) => typeof x === 'string'),
      updatedAt: str(graph.updatedAt),
    };
  }

  const block = (b: any, i: number): any => {
    const base = { ...b, id: str(b.id, `b${i + 1}`), title: opt(b.title), under: opt(b.under), ask: opt(b.ask), to: Array.isArray(b.to) ? b.to.filter((x: unknown) => typeof x === 'string') : typeof b.to === 'string' ? [b.to] : undefined };
    switch (b.type) {
      case 'text':
        return { ...base, md: str(b.md) };
      case 'answer':
        return { ...base, text: str(b.text), note: opt(b.note) };
      case 'needs':
        return {
          ...base,
          items: keep<any>(arr(b.items), (q) => isObj(q) && typeof q.id === 'string').map((q: any) => ({ ...q, question: str(q.question), hint: opt(q.hint), options: Array.isArray(q.options) ? q.options.filter((o: unknown) => typeof o === 'string') : undefined })),
        };
      case 'checklist':
        return { ...base, items: keep<any>(arr(b.items), isObj).map((it: any) => ({ ...it, text: str(it.text), note: opt(it.note), done: !!it.done })) };
      case 'gallery':
      case 'pano':
        return { ...base, items: keep<any>(arr(b.items), (it) => isObj(it) && typeof it.src === 'string') };
      case 'table':
        return { ...base, columns: arr(b.columns).map((c) => str(c)), rows: keep<any>(arr(b.rows), Array.isArray).map((r: any[]) => r.map((c) => str(c))) };
      case 'art':
        return { ...base, src: opt(b.src), html: opt(b.html), caption: opt(b.caption) };
      default:
        return base; // остальные виды блоков страхует ловушка ошибок вокруг каждой части отчёта
    }
  };
  const reports: Record<string, any> = {};
  for (const [id, r] of Object.entries(isObj(d.reports) ? d.reports : {})) {
    if (!isObj(r)) {
      fixed++;
      continue;
    }
    if (!Array.isArray(r.blocks)) fixed++;
    reports[id] = {
      ...r,
      bubbleId: id,
      tldr: str(r.tldr),
      updatedAt: str(r.updatedAt),
      blocks: keep<any>(arr(r.blocks), (b) => isObj(b) && typeof b.type === 'string').map(block),
      log: keep<any>(arr(r.log), (l) => isObj(l) && typeof l.at === 'string').map((l: any) => ({ ...l, what: str(l.what), changed: arr(l.changed).filter((x) => typeof x === 'string'), added: arr(l.added).filter((x) => typeof x === 'string'), rewrite: opt(l.rewrite) })),
      dropped: keep<any>(arr(r.dropped), (x) => isObj(x) && typeof x.at === 'string' && isObj(x.block) && typeof x.block.type === 'string').map((x: any, i: number) => ({ ...x, block: block(x.block, i) })),
    };
  }

  const data = {
    ...d,
    graph,
    reports,
    comments: keep<any>(arr(d.comments), (c) => isObj(c) && typeof c.id === 'string' && typeof c.bubbleId === 'string').map((c: any) => ({ ...c, text: str(c.text), at: str(c.at), author: c.author === 'claude' ? 'claude' : 'user' })),
    messages: keep<any>(arr(d.messages), (m) => isObj(m) && typeof m.id === 'string').map((m: any) => ({ ...m, text: str(m.text), at: str(m.at), fragments: keep<any>(arr(m.fragments), (f) => isObj(f) && typeof f.bubble === 'string') })),
    state: isObj(d.state) ? d.state : {},
    settings: isObj(d.settings) ? d.settings : {},
    helpers: arr(d.helpers).filter(isObj),
    now: {
      main: isObj(d.now) && isObj(d.now.main) && typeof d.now.main.text === 'string' ? d.now.main : undefined,
      helpers: isObj(d.now) ? arr(d.now.helpers).filter((h) => isObj(h) && typeof h.text === 'string') : [],
    },
    rules: arr(d.rules).filter((r) => isObj(r) && typeof r.text === 'string'),
    watch: isObj(d.watch) ? { alive: !!d.watch.alive } : { alive: false },
    problems: arr(d.problems).map((p) => str(p, 'неизвестная ошибка')),
    serverTime: str(d.serverTime),
  } as unknown as Snapshot;
  return { data, fixed };
}

/** Настройка с набором допустимых значений: чужое значение заменяется обычным. */
export function oneOf<T extends string>(v: unknown, allowed: readonly T[], fallback: T): T {
  return (allowed as readonly unknown[]).includes(v) ? (v as T) : fallback;
}
