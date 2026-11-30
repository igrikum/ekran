import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { actions, get, set, useStore, useT } from '../store';
import { asleep, bubbleHue, dueInfo, blockersOf, changesSince, claudeTurn, fmtDay, fmtTime, fmtWhen, groupId, groupOf, groupsOf, plural, remindWhen, stepsOf } from '../lib';
import type { Bubble } from '../types';
import { Icon } from '../ui/Icon';
import { StatusGlyph } from '../ui/status';
import { Sort } from './Sort';
import './inbox.css';
import './list.css';

interface Group {
  key: string;
  title: string;
  hint?: string;
  color?: string;
  rows: Bubble[];
  action?: 'acceptAll';
}

/**
 * Вид списком — те же пузыри, что на графе, но в порядке «что от меня нужно».
 * Граф показывает структуру, список отвечает на вопрос «что делать сейчас».
 */
export function ListView({ ideas = false }: { ideas?: boolean }) {
  const t = useT();
  // та же правда, что в отчёте: сторож не спит — Claude возьмётся сам
  const awake = useStore((st) => !!st.data.watch?.alive);
  const lang = useStore((s) => s.settings.lang);
  const colorBy = useStore((s) => s.settings.bubbleColor);
  const graph = useStore((s) => s.data.graph)!;
  const comments = useStore((s) => s.data.comments);
  const side = useStore((s) => s.side);
  const since = useStore((s) => s.since);
  const acks = useStore((s) => s.acks);
  const unread = useStore((s) => s.unread);
  const shot = useStore((s) => s.shot);
  const reports = useStore((s) => s.data.reports);
  // «Вид» → порядок списка (решение 244)
  const listSort = useStore((s) => s.listSort);
  const turn = useMemo(() => claudeTurn(graph, reports, comments), [graph, reports, comments]);

  const fresh = useMemo(() => new Set(changesSince(graph, comments, since, lang, acks, unread).map((c) => c.bubble.id)), [graph, comments, since, lang, acks, unread]);

  const groups = useMemo<Group[]>(() => {
    const byWeight = (a: Bubble, b: Bubble) => b.weight - a.weight || +new Date(b.updatedAt) - +new Date(a.updatedAt);
    if (ideas) {
      // Копилка: идеи по темам. Делать их ещё не решили, поэтому на графе их нет.
      const byCat = new Map<string, Bubble[]>();
      for (const b of graph.bubbles.filter((x) => x.status === 'idea' && !x.archived)) byCat.set(groupId(graph, b), [...(byCat.get(groupId(graph, b)) ?? []), b]);
      return groupsOf(graph)
        .filter((c) => byCat.has(c.id))
        .map((c) => ({ key: `idea-${c.id}`, title: (lang === 'en' ? c.titleEn : c.title) ?? c.title, color: `oklch(0.62 0.15 ${c.hue})`, rows: byCat.get(c.id)!.sort(byWeight) }));
    }
    if (side === 'back') {
      const weeks = new Map<number, Bubble[]>();
      for (const b of graph.bubbles.filter((x) => x.archived)) {
        const d = new Date(b.archived!.at);
        d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
        d.setHours(0, 0, 0, 0);
        weeks.set(+d, [...(weeks.get(+d) ?? []), b]);
      }
      return [...weeks.entries()]
        .sort((a, b) => b[0] - a[0])
        .map(([start, rows]) => {
          const end = new Date(start);
          end.setDate(end.getDate() + 6);
          return { key: String(start), title: `${fmtDay(start, lang)} – ${fmtDay(+end, lang)}`, rows: rows.sort((a, b) => +new Date(b.archived!.at) - +new Date(a.archived!.at)) };
        });
    }
    // шаги живой цели стоят под ней, а не по разделам (решение 277)
    const all = graph.bubbles.filter((b) => !b.archived && b.status !== 'idea' && !(b.goal && graph.bubbles.some((x) => x.id === b.goal && !x.archived && x.status !== 'idea')));
    if (listSort === 'due') {
      // сначала то, у чего есть срок, — по сроку; потом остальное, свежее сверху
      const at = (b: Bubble) => Math.min(b.remind ? +new Date(b.remind.at) : Infinity, b.due ? +new Date(b.due) : Infinity);
      return [{ key: 'due', title: t('По сроку', 'By time'), hint: t('Сначала задачи с напоминанием — по дате, потом остальные', 'Tasks with a reminder first, by date, then the rest'), rows: [...all].sort((a, b) => at(a) - at(b) || +new Date(b.updatedAt) - +new Date(a.updatedAt)) }];
    }
    if (listSort === 'changed') return [{ key: 'changed', title: t('По изменению', 'By last change'), hint: t('Что менялось недавно — сверху', 'Most recently changed first'), rows: [...all].sort((a, b) => +new Date(b.updatedAt) - +new Date(a.updatedAt)) }];
    // отложенные до срока (решение 243) — отдельно, внизу, по дням; в остальных разделах их нет
    const live = all.filter((b) => !asleep(b));
    const sleeping = all.filter((b) => asleep(b)).sort((a, b) => +new Date(a.remind!.at) - +new Date(b.remind!.at));
    const dayOf = (at: string) => {
      const d = new Date(at);
      const n = new Date();
      const diff = Math.round((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(n.getFullYear(), n.getMonth(), n.getDate())) / 864e5);
      if (diff <= 0) return t('сегодня', 'today');
      if (diff === 1) return t('завтра', 'tomorrow');
      if (diff < 7) return d.toLocaleDateString(lang === 'ru' ? 'ru-RU' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
      return t('через неделю и дальше', 'next week and later');
    };
    const later: Group[] = [];
    for (const b of sleeping) {
      const day = dayOf(b.remind!.at);
      const g = later.find((x) => x.title.endsWith(day));
      if (g) g.rows.push(b);
      else later.push({ key: `later-${later.length}`, title: `${t('Позже', 'Later')}, ${day}`, hint: later.length ? undefined : t('До срока этих задач нет на графе и в очереди Claude. В срок — уведомление, и задача вернётся золотой', 'Until their time these tasks are off the graph and out of Claude\'s queue. Then you get a notification and the task comes back gold'), color: 'var(--ink-3)', rows: [b] });
    }
    const idleStep = (b: Bubble) => b.status === 'new' && !!b.goal && !graph.bubbles.find((x) => x.id === b.goal)?.autopilot?.on;
    const held = live.filter((b) => (b.status === 'new' || b.status === 'working') && !turn.has(b.id) && !idleStep(b) && blockersOf(graph, b).length > 0);
    const heldIds = new Set(held.map((b) => b.id));
    return [
      { key: 'waiting', title: t('Ждёт тебя', 'Waiting for you'), hint: t('Здесь нужен твой ответ или решение', 'Your answer or decision is needed'), color: 'var(--warn)', rows: live.filter((b) => (b.status === 'waiting' || b.status === 'blocked') && !turn.has(b.id)).sort((a, b) => (b.reminded ? 1 : 0) - (a.reminded ? 1 : 0) || byWeight(a, b)) },
      { key: 'turn', title: t('Ты ответил — ход за Claude', "You answered — Claude's move"), hint: awake ? t('Claude уже видит ответ и берётся сам. В чат писать не нужно', 'Claude already sees it and picks it up. No need to write in the chat') : t('Claude продолжит при твоём следующем сообщении в чате', 'Claude continues with your next chat message'), color: 'var(--work)', rows: live.filter((b) => turn.has(b.id)).sort(byWeight) },
      { key: 'done', title: t('Готово — прими', 'Done — accept'), hint: t('Посмотри и нажми «Принять»: пузырь уйдёт на Изнанку', 'Review and press Accept: the bubble moves to the Underside'), color: 'var(--ok)', rows: live.filter((b) => b.status === 'done' && !turn.has(b.id)).sort(byWeight), action: 'acceptAll' as const },
      { key: 'working', title: t('В работе', 'In progress'), color: 'var(--work)', rows: live.filter((b) => b.status === 'working' && !heldIds.has(b.id)).sort(byWeight) },
      { key: 'ready', title: t('Можно брать', 'Ready to start'), hint: t('Новое и ничем не заблокировано', 'New and not blocked by anything'), color: 'var(--info)', rows: live.filter((b) => b.status === 'new' && !heldIds.has(b.id) && !turn.has(b.id) && !idleStep(b)).sort(byWeight) },
      { key: 'held', title: t('Ждут другой пузырь', 'Waiting on another bubble'), rows: held.sort(byWeight) },
      // шаги цели, которую ещё не запустили или поставили на паузу (решение 257): ни «можно брать», ни очередь — ждут кнопки «Запустить» в цели
      { key: 'goalwait', title: t('Ждут запуска цели', 'Waiting for their goal to start'), hint: t('Шаги пойдут сами, когда в цели нажмут «Запустить»', 'The steps run once their goal is started'), rows: live.filter((b) => idleStep(b) && !turn.has(b.id)) },
      ...later,
    ].filter((g) => g.rows.length > 0);
  }, [graph, side, lang, t, turn, ideas, awake, listSort]);

  const catOf = (b: Bubble) => groupOf(graph, b);
  const total = groups.reduce((n, g) => n + g.rows.length, 0);

  // Разбор Копилки по одной карточке: значок у названия или клавиша R (в русской раскладке — К)
  const [sorting, setSorting] = useState<string[] | null>(null);
  const canSort = ideas && total > 0;
  const startSort = () => setSorting(groups.flatMap((g) => g.rows.map((b) => b.id)));
  useEffect(() => {
    if (!canSort || sorting) return;
    const onKey = (e: KeyboardEvent) => {
      const s = get();
      const el = e.target as HTMLElement | null;
      if (e.metaKey || e.ctrlKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(el?.tagName ?? '') || el?.isContentEditable) return;
      if (s.open || s.spotlight || s.settingsOpen || s.help || s.morning !== 'off' || s.menu) return;
      if (e.key.toLowerCase() !== 'r' && e.key.toLowerCase() !== 'к') return;
      e.preventDefault();
      startSort();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  return (
    <motion.div className="inbox list scroll" initial={shot ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.25 }}>
      <div className="inbox-col list-col">
        <header className={`inbox-head${canSort ? ' stash-head' : ''}`}>
          <h1>{ideas ? t('Копилка', 'Stash') : side === 'back' ? t('Изнанка списком', 'The Underside as a list') : t('Список', 'List')}</h1>
          {!ideas && side === 'front' && (
            // порядок списка — здесь, в самом списке (решение 245), а не в «Виде»
            <div className="vp-seg list-sort" role="radiogroup" aria-label={t('Порядок', 'Order')}>
              {(['sections', 'due', 'changed'] as const).map((k) => (
                <button key={k} role="radio" aria-checked={listSort === k} className={listSort === k ? 'on' : ''} onClick={() => set({ listSort: k })}>
                  {{ sections: t('По разделам', 'Sections'), due: t('По сроку', 'By time'), changed: t('По изменению', 'By change') }[k]}
                </button>
              ))}
            </div>
          )}
          {canSort && (
            // главное действие Копилки: разбор по одной карточке — крупно и с подписью, а не значком
            <button className="sort-cta" onClick={startSort} title={t('Разобрать по одной — клавиша R', 'Sort one by one — key R')}>
              <span className="sort-cta-deck" aria-hidden>
                <i />
                <i />
                <i />
              </span>
              <span className="sort-cta-text">{t('Разобрать по одной', 'Sort one by one')}</span>
              <b className="sort-cta-n">{total}</b>
            </button>
          )}
          <p>
            {ideas
              ? t('Идеи, по которым ещё не решили. На графе их нет. «Берём» — идея становится задачей, «Снять» — уходит на Изнанку.', 'Ideas not decided yet. They are not on the graph. Take it — it becomes a task. Drop it — it goes to the Underside.')
              : side === 'back'
              ? t('Всё принятое и снятое, по неделям. Свежие сверху.', 'Everything accepted or dropped, week by week. Newest first.')
              : t('Те же пузыри, что на графе, в порядке «что от меня нужно».', 'The same bubbles as on the graph, ordered by what needs you.')}
          </p>
        </header>
        {total === 0 && <p className="inbox-none">{ideas ? t('Копилка пуста. Скажи «запиши как идею» — и она появится здесь.', 'The stash is empty. Say “note it as an idea” and it will appear here.') : t('Здесь пока пусто.', 'Nothing here yet.')}</p>}
        {groups.map((g) => (
          <section key={g.key} id={g.key === 'later-0' ? 'later' : undefined} className="lgroup" style={{ ['--gc' as string]: g.color ?? 'var(--ink-3)' }}>
            <header>
              <h2>
                {g.title}
                <em>{g.rows.length}</em>
              </h2>
              {g.hint && <span>{g.hint}</span>}
              {g.action === 'acceptAll' && g.rows.length > 1 && (
                <button className="link" onClick={() => void actions.archiveDone()}>
                  {lang === 'ru' ? `Принять все ${g.rows.length}` : `Accept all ${g.rows.length}`}
                </button>
              )}
            </header>
            <div className="lrows">
              {g.rows.map((b) => {
                const cat = catOf(b);
                const by = g.key === 'held' ? blockersOf(graph, b) : [];
                const sub = b.status === 'waiting' || b.status === 'blocked' ? b.needs ?? b.summary : b.archived?.reason ?? b.summary;
                return (
                  <div key={b.id} className="lrow hue" style={{ ['--h' as string]: bubbleHue(graph, b, colorBy, turn) }}>
                    <button className="lrow-main" onClick={() => actions.openBubble(b.id)}>
                      <StatusGlyph status={g.key === 'turn' || turn.has(b.id) ? 'new' : b.status} size={18} />
                      <span className="lrow-text">
                        <b>
                          {b.title}
                          {fresh.has(b.id) && <i className="lrow-fresh" title={t('Изменилось с тех пор, как ты открывал этот пузырь', 'Changed since you last opened it')} />}
                        </b>
                        <span>{by.length ? `${t('после', 'after')}: ${by.map((x) => x.title).join(', ')}` : sub}</span>
                      </span>
                      {/* подпись группы — всегда в цвете группы, даже когда строка покрашена по статусу */}
                      <span className="lrow-cat hue" style={{ ['--h' as string]: cat?.hue ?? 265 }}>
                        <span className="dot" />
                        {(lang === 'en' ? cat?.titleEn : cat?.title) ?? cat?.title ?? b.category}
                      </span>
                      <span className={`lrow-when${b.reminded ? ' is-fired' : ''}`}>
                        {/* у отложенной — когда вернётся; у сработавшей — когда сработала; у остальных — когда менялась */}
                        {asleep(b) && b.remind
                          ? `⏰ ${remindWhen(b.remind.at, lang)}${b.remind.every ? `, ${{ day: t('каждый день', 'daily'), weekdays: t('по будням', 'weekdays'), week: t('каждую неделю', 'weekly'), month: t('каждый месяц', 'monthly') }[b.remind.every]}` : ''}`
                          : b.reminded
                            ? `⏰ ${t('сработало', 'fired')} ${fmtTime((b.reminded as { at: string }).at)}`
                            : b.due && b.status !== 'done'
                              ? `⚑ ${dueInfo(b.due, lang).text}`
                              : fmtWhen(b.archived?.at ?? b.updatedAt, lang)}
                      </span>
                    </button>
                    {!ideas && side === 'front' && stepsOf(graph.bubbles, b.id).length > 0 && (
                      <div className="lrow-steps">
                        {stepsOf(graph.bubbles, b.id).map((x, i) => (
                          <button key={x.id} className={`is-${x.status}`} onClick={() => actions.openBubble(x.id)} title={x.title}>
                            <i>{x.status === 'done' ? <Icon name="check" size={10} stroke={2.8} /> : i + 1}</i>
                            <span>{x.title}</span>
                          </button>
                        ))}
                      </div>
                    )}
                    {ideas && (
                      <>
                        <button className="accept-btn take" onClick={() => void actions.status(b.id, 'new', 'Взято из Копилки')} title={t('Взять в работу: идея появится на графе как задача', 'Take it: the idea becomes a task on the graph')}>
                          {t('Берём', 'Take it')}
                        </button>
                        <button className="lrow-restore" onClick={() => void actions.archive(b.id)} title={t('Снять: идея уйдёт на Изнанку', 'Drop: moves to the Underside')}>
                          <Icon name="archive" size={16} />
                        </button>
                      </>
                    )}
                    {g.key === 'done' && (
                      <button className="accept-btn" onClick={() => void actions.archive(b.id)} title={t('Принять: пузырь уйдёт на Изнанку', 'Accept: moves to the Underside')}>
                        <Icon name="check" size={15} stroke={2.4} />
                        {t('Принять', 'Accept')}
                      </button>
                    )}
                    {side === 'back' && !ideas && (
                      <button className="lrow-restore" onClick={() => void actions.restore(b.id)} title={t('Вернуть на лицевую сторону', 'Bring back to the front')}>
                        <Icon name="restore" size={16} />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        ))}
        {side === 'front' && !ideas && total > 0 && (
          <p className="list-foot">
            {lang === 'ru' ? `${total} ${plural(total, 'пузырь', 'пузыря', 'пузырей')} на лицевой стороне.` : `${total} bubbles on the front side.`}{' '}
            <button className="link" onClick={() => actions.flipTo('back')}>
              {t('Показать Изнанку', 'Show the Underside')}
            </button>
          </p>
        )}
      </div>
      {createPortal(<AnimatePresence>{sorting && <Sort ids={sorting} onClose={() => setSorting(null)} />}</AnimatePresence>, document.querySelector('.app') ?? document.body)}
    </motion.div>
  );
}
