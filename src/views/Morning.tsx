import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { actions, get, set, useStore, useT } from '../store';
import { NOTES, unseenNotes, WHATS_NEW_EVENT, WhatsNew, type WhatsNewEntry } from './WhatsNew';
import { bubbleHue, changesSince, fmtWhen, plural, type Change, type ChangeKind } from '../lib';
import { Icon } from '../ui/Icon';
import { Persona, type Mood } from '../ui/Persona';
import { WishHint } from '../ui/Wish';
import { buildSlides, finish, Reel } from './Reel';
import './morning.css';

export function Morning() {
  const mode = useStore((s) => s.morning);
  const loaded = useStore((s) => !!s.data.graph);
  const [wn, setWn] = useState<{ list: WhatsNewEntry[]; from: number | null; peek?: boolean } | null>(null);
  // после поздравления и «Что нового» — один раз подсказка про пожелание разработчику; peek — просмотр по ?thanks=1, без отметки
  const [hint, setHint] = useState<'real' | 'peek' | null>(null);
  const decided = useRef(false);
  const wnRef = useRef(wn);
  wnRef.current = wn;
  // При входе: есть версии новее последней закрытой — окно «Что нового» встаёт вместо сводки; закрыл — дальше обычная сводка.
  // Решается один раз, по первым данным. ?summary=0 — без окон при входе; в снимке (?shot=1) — только с ?summary=1.
  useEffect(() => {
    if (!loaded || decided.current) return;
    decided.current = true;
    const s = get();
    const p = new URLSearchParams(location.search);
    const forced = p.get('summary');
    // Окна после обновления нет вовсе (пользователь, 24.11.2026: «Никаких больше плашек с обновлением»). Старый адрес
    // с ?thanks=1 (просмотр поздравления) убираем из строки адреса, чтобы окно не вылезало после каждой перезагрузки.
    if (p.has('thanks')) {
      p.delete('thanks');
      history.replaceState(null, '', `${location.pathname}${p.toString() ? `?${p}` : ''}${location.hash}`);
    }
    if (forced === '0' || p.has('stories') || (s.shot && forced !== '1')) return;
    // само после обновления окно не открывается никогда; «Что нового» — только кнопкой в настройках
  }, [loaded]);
  useEffect(() => {
    const open = () => {
      const top = get().data.version || NOTES[0]?.version || 0;
      const list = NOTES.filter((e) => e.version <= top).slice(0, 3);
      if (list.length) setWn({ list, from: null });
    };
    window.addEventListener(WHATS_NEW_EVENT, open);
    return () => window.removeEventListener(WHATS_NEW_EVENT, open);
  }, []);
  const closeWn = useCallback(() => {
    const cur = wnRef.current;
    const peek = cur?.peek;
    setWn(null);
    // окно открылось само (после обновления) — дальше подсказка про пожелание, если её ещё не видели; из настроек — нет
    if (cur?.from != null && !get().shot && (peek || !get().data.state.hints?.wish)) setHint(peek ? 'peek' : 'real');
    // После «Что нового», открывшегося само, сводку «Пока тебя не было» в этот заход не показываем — перебор
    // (пользователь: «больше не показываем следующую карточку, пока вас не было» — два окна подряд это слишком навязчиво).
    // Новое не отмечается прочитанным: сводка покажет его в следующий заход.
    if (cur?.from != null) set({ morning: 'off' });
    if (peek) return;
    const top = get().data.version || NOTES[0]?.version || 0;
    const seen = get().data.state.seenVersion;
    if (top && (seen == null || top > seen)) void actions.seenVersion(top);
  }, []);
  return (
    <AnimatePresence>
      {wn ? (
        <WhatsNew key="whatsnew" list={wn.list} from={wn.from} onClose={closeWn} />
      ) : hint ? (
        <WishHint
          key="wishhint"
          onDone={() => {
            if (hint === 'real') void actions.hint('wish');
            setHint(null);
          }}
        />
      ) : mode !== 'off' ? (
        <Summary key={mode} stories={mode === 'stories'} />
      ) : null}
    </AnimatePresence>
  );
}

function useChanges() {
  const graph = useStore((s) => s.data.graph);
  const comments = useStore((s) => s.data.comments);
  const since = useStore((s) => s.since);
  const lang = useStore((s) => s.settings.lang);
  const acks = useStore((s) => s.acks);
  const unread = useStore((s) => s.unread);
  return useMemo(() => (graph ? changesSince(graph, comments, since, lang, acks, unread) : []), [graph, comments, since, lang, acks, unread]);
}

/* Сводка при входе. Есть вопросы к нему или готовое к «Принять» — окно становится сторис (Reel): по слайду на задачу.
   Нет — короткий привет: что изменилось, по колонкам. «Пролистать по одному» открывает те же сторис вместе с новостями. */
function Summary({ stories }: { stories: boolean }) {
  const t = useT();
  const lang = useStore((s) => s.settings.lang);
  const since = useStore((s) => s.since);
  const shot = useStore((s) => s.shot);
  const graph = useStore((s) => s.data.graph)!;
  const changes = useChanges();
  // слайды и вид окна решаются при входе: пока он листает, окно не перестраивается
  const [slides] = useState(() => buildSlides(stories));
  const reel = stories || slides.length > 0;
  const h = new Date().getHours();
  const hello = h < 5 ? t('Доброй ночи', 'Good night') : h < 12 ? t('Доброе утро', 'Good morning') : h < 18 ? t('Добрый день', 'Good afternoon') : t('Добрый вечер', 'Good evening');
  const groups: { kind: ChangeKind; ru: string; en: string; color: string }[] = [
    { kind: 'waiting', ru: 'Ждёт тебя', en: 'Waiting for you', color: 'var(--warn)' },
    { kind: 'done', ru: 'Готово', en: 'Done', color: 'var(--ok)' },
    { kind: 'new', ru: 'Появилось', en: 'New', color: 'var(--info)' },
  ];
  const by = (k: ChangeKind) => changes.filter((c) => c.kind === k || (k === 'new' && c.kind === 'updated'));
  const mood: Mood = !changes.length ? 'idle' : by('waiting').length ? 'waiting' : 'done';
  const colorBy = useStore((st) => st.settings.bubbleColor);
  const hue = (c: Change) => bubbleHue(graph, c.bubble, colorBy);
  return (
    <>
      <motion.div className="sheet-scrim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={finish} />
      <div className="sheet-wrap">
        <motion.section
          className={`morning glass${reel ? ' reel' : ''}`}
          initial={shot ? false : { opacity: 0, y: 30, scale: 0.94 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, scale: 0.95, y: 10, transition: { duration: 0.16 } }}
          transition={{ type: 'spring', stiffness: 260, damping: 26 }}
          role="dialog"
          aria-label={t('Что нового', "What's new")}
        >
          {reel ? (
            <Reel slides={slides} />
          ) : (
            <>
              <div className="morning-face">
                <Persona mood={mood} size={84} still={shot} />
              </div>
              <h1>{hello}</h1>
              {changes.length > 0 ? (
                <>
                  <p className="morning-sub">
                    {lang === 'ru'
                      ? `С прошлого визита (${fmtWhen(since!, lang)}) ${plural(changes.length, 'изменился', 'изменились', 'изменилось')} ${changes.length} ${plural(changes.length, 'пузырь', 'пузыря', 'пузырей')}.`
                      : `${changes.length} bubbles changed since your last visit (${fmtWhen(since!, lang)}).`}
                  </p>
                  {/* пустые колонки не показываем: «0 ждёт тебя» рядом с заполненной выглядело поломкой */}
                  <div className="morning-groups" style={{ gridTemplateColumns: `repeat(${Math.max(1, groups.filter((g) => by(g.kind).length).length)}, minmax(0, 1fr))` }}>
                    {groups.map((g) => {
                      const list = by(g.kind);
                      if (!list.length) return null;
                      return (
                        <div key={g.kind} className="morning-group" style={{ ['--gc' as string]: g.color }}>
                          <div className="morning-group-head">
                            <b>{list.length}</b>
                            <span>{lang === 'ru' ? g.ru : g.en}</span>
                          </div>
                          <ul>
                            {list.slice(0, 4).map((c) => (
                              <li key={c.bubble.id}>
                                <button
                                  className="hue"
                                  style={{ ['--h' as string]: hue(c) }}
                                  onClick={() => {
                                    finish();
                                    actions.fly('bubble', c.bubble.id);
                                    actions.openBubble(c.bubble.id);
                                  }}
                                >
                                  <span className="dot" />
                                  {c.bubble.title}
                                </button>
                              </li>
                            ))}
                            {list.length > 4 && <li className="more">{lang === 'ru' ? `и ещё ${list.length - 4}` : `+${list.length - 4} more`}</li>}
                          </ul>
                        </div>
                      );
                    })}
                  </div>
                  <div className="morning-actions">
                    <button className="btn primary" onClick={() => set({ morning: 'stories' })}>
                      <Icon name="play" size={16} stroke={2} />
                      {t('Пролистать по одному', 'Go through one by one')}
                    </button>
                    <button className="btn" onClick={finish}>
                      {t('К графу', 'To the graph')}
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <p className="morning-sub">{t('Ничего нового. Всё так, как ты оставил.', 'Nothing new. Everything is as you left it.')}</p>
                  <div className="morning-actions">
                    <button className="btn primary" onClick={finish}>
                      {t('К графу', 'To the graph')}
                    </button>
                  </div>
                </>
              )}
            </>
          )}
        </motion.section>
      </div>
    </>
  );
}
