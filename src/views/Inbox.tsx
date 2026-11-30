import { useEffect, useMemo, useRef } from 'react';
import { motion } from 'motion/react';
import { actions, set, useStore, useT } from '../store';
import { fmtWhen, groupOf, media, plural, resolveFragments } from '../lib';
import type { Bubble, Message } from '../types';
import { Icon } from '../ui/Icon';
import { StatusGlyph } from '../ui/status';
import './inbox.css';

/** «Входящие»: исходные сообщения дословно. Каждый фрагмент подсвечен цветом пузыря, которым он стал. */
export function Inbox() {
  const t = useT();
  const messages = useStore((s) => s.data.messages);
  const shot = useStore((s) => s.shot);
  const hasBack = useStore((s) => !!s.returnTo);
  // Номер сообщения — по порядку получения, а показываем свежие сверху: за последним не нужно листать вниз.
  const sorted = useMemo(() => {
    const byTime = [...messages].sort((a, b) => +new Date(a.at) - +new Date(b.at) || a.id.localeCompare(b.id));
    return byTime.map((m, i) => ({ m, n: i + 1 })).reverse();
  }, [messages]);
  return (
    // Окно поверх графа (решение 236): щелчок мимо, крестик или Esc — назад туда, откуда открыли
    <motion.div className="inbox-scrim" initial={shot ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.2 }} onClick={() => actions.toggleInbox()}>
    <motion.div className={`inbox scroll${hasBack ? ' has-back' : ''}`} initial={shot ? false : { opacity: 0, y: 18, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ type: 'spring', stiffness: 300, damping: 30 }} onClick={(e) => e.stopPropagation()}>
      <div className="inbox-col">
        <header className="inbox-head">
          <button className="sheet-close inbox-close" onClick={() => actions.toggleInbox()} aria-label={t('Закрыть', 'Close')} title={t('Закрыть  Esc', 'Close  Esc')}>
            <Icon name="close" size={16} stroke={2} />
          </button>
          <h1>{t('Входящие', 'Inbox')}</h1>
          <p>{t('Твои сообщения дословно, свежие сверху. Цветной кусок — какая задача из него получилась: цифра — номер задачи в этом сообщении, цвет — её группа. Наведи — подсветится пузырь справа, нажми — откроется отчёт. Процент — сколько сообщения уже разобрано.', 'Your messages verbatim, newest first. A coloured part shows which task came from it: the number is the task within this message, the colour is its group. Hover to highlight the bubble on the right, click to open its report. The percentage shows how much of the message is sorted.')}</p>
        </header>
        {sorted.length === 0 && <p className="inbox-none">{t('Сообщений пока нет.', 'No messages yet.')}</p>}
        {sorted.map(({ m, n }) => (
          <MessageCard key={m.id} m={m} n={n} />
        ))}
      </div>
    </motion.div>
    </motion.div>
  );
}

function MessageCard({ m, n }: { m: Message; n: number }) {
  const t = useT();
  const lang = useStore((s) => s.settings.lang);
  const graph = useStore((s) => s.data.graph)!;
  const hover = useStore((s) => s.inboxHover);
  const ref = useRef<HTMLDivElement>(null);
  const { spans, missing, covered } = useMemo(() => resolveFragments(m), [m]);
  const order = useMemo(() => {
    const ids: string[] = [];
    for (const s of spans) if (s.bubble && !ids.includes(s.bubble)) ids.push(s.bubble);
    return ids;
  }, [spans]);
  const bubbles = order.map((id) => graph.bubbles.find((b) => b.id === id)).filter(Boolean) as Bubble[];
  const hueOf = (b?: Bubble) => groupOf(graph, b)?.hue ?? 265;
  const count = spans.filter((s) => s.bubble).length;

  // пришли из отчёта по «показать в исходном сообщении» — докручиваем до нужного фрагмента
  useEffect(() => {
    if (!hover) return;
    const el = ref.current?.querySelector(`[data-b="${CSS.escape(hover)}"]`);
    el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const open = (b: Bubble) => {
    if (b.archived) {
      set({ view: 'graph' });
      actions.flipTo('back');
      window.setTimeout(() => actions.openBubble(b.id), 1000);
    } else actions.openBubble(b.id);
  };

  return (
    <article className="msg" ref={ref}>
      <header className="msg-head">
        <span className="msg-n">{n}</span>
        <div>
          <b>{lang === 'ru' ? `Сообщение ${n}` : `Message ${n}`}</b>
          <span>
            {m.source === 'voice' ? t('надиктовано голосом', 'dictated') : t('текстом', 'typed')}, {fmtWhen(m.at, lang)}, {m.text.length.toLocaleString('ru-RU')} {t('знаков', 'chars')}
          </span>
        </div>
        <div className="msg-cover" title={t('Какая доля текста разобрана на пузыри', 'Share of text turned into bubbles')}>
          <svg viewBox="0 0 36 36" width="38" height="38">
            <circle cx="18" cy="18" r="15" fill="none" stroke="var(--fill-2)" strokeWidth="4" />
            <circle cx="18" cy="18" r="15" fill="none" stroke="var(--ok)" strokeWidth="4" strokeLinecap="round" strokeDasharray={`${covered * 94.25} 94.25`} transform="rotate(-90 18 18)" />
          </svg>
          <div>
            <b>{Math.round(covered * 100)}%</b>
            <span>
              {lang === 'ru'
                ? `${count} ${plural(count, 'фрагмент', 'фрагмента', 'фрагментов')} → ${bubbles.length} ${plural(bubbles.length, 'пузырь', 'пузыря', 'пузырей')}`
                : `${count} ${count === 1 ? 'fragment' : 'fragments'} → ${bubbles.length} ${bubbles.length === 1 ? 'bubble' : 'bubbles'}`}
            </span>
          </div>
        </div>
      </header>
      {m.attachments?.map((a, i) =>
        a.src ? (
          // файл, прикреплённый скрепкой в строке внизу: картинка — миниатюрой, остальное — строкой; щелчок открывает сам файл
          <a key={i} className={`msg-attach is-file${a.kind === 'image' ? ' is-image' : ''}`} href={media(a.src)} target="_blank" rel="noreferrer">
            {a.kind === 'image' ? <img src={media(a.src)} alt="" loading="lazy" /> : <Icon name="file" size={16} />}
            <span>{a.note}</span>
          </a>
        ) : (
          <div key={i} className="msg-attach">
            <Icon name="file" size={16} />
            <span>{a.note}</span>
          </div>
        ),
      )}
      {missing.length > 0 && (
        <div className="msg-missing">
          <Icon name="bang" size={16} stroke={2.2} />
          {lang === 'ru' ? `Не нашёл в тексте ${missing.length} ${plural(missing.length, 'фрагмент', 'фрагмента', 'фрагментов')}: ${missing.map((f) => f.bubble).join(', ')}` : `${missing.length} fragments not found: ${missing.map((f) => f.bubble).join(', ')}`}
        </div>
      )}
      <div className={`msg-grid${hover ? ' has-hover' : ''}`}>
        <p className="msg-text selectable">
          {spans.map((s, i) => {
            const text = m.text.slice(s.start, s.end);
            if (!s.bubble) return <span key={i} className="frag-none">{text}</span>;
            const b = graph.bubbles.find((x) => x.id === s.bubble);
            const fr = m.fragments[s.index];
            return (
              <mark
                key={i}
                className={`frag hue${hover === s.bubble ? ' on' : ''}${fr?.guess ? ' guess' : ''}${fr?.disputed ? ' disputed' : ''}`}
                data-b={s.bubble}
                style={{ ['--h' as string]: hueOf(b) }}
                onMouseEnter={() => set({ inboxHover: s.bubble })}
                onMouseLeave={() => set({ inboxHover: null })}
                onClick={() => b && open(b)}
                title={b?.title}
              >
                <sup>
                  {order.indexOf(s.bubble) + 1}
                  {(fr?.guess || fr?.disputed) && '?'}
                </sup>
                {/* невидимая склейка: номер не остаётся один в конце строки */}
                {'\u2060'}
                {text}
              </mark>
            );
          })}
        </p>
        <aside className="msg-rail">
          <label>{t('Стало пузырями', 'Became bubbles')}</label>
          {bubbles.map((b, i) => (
            <button key={b.id} className={`rail-item hue${hover === b.id ? ' on' : ''}`} style={{ ['--h' as string]: hueOf(b) }} onMouseEnter={() => set({ inboxHover: b.id })} onMouseLeave={() => set({ inboxHover: null })} onClick={() => open(b)}>
              <i>{i + 1}</i>
              <span>{b.title}</span>
              {b.archived ? <Icon name="archive" size={13} style={{ color: 'var(--ink-3)' }} /> : <StatusGlyph status={b.status} size={14} />}
            </button>
          ))}
          {bubbles
            .filter((b) => m.fragments.some((f) => f.bubble === b.id && (f.guess || f.disputed)))
            .map((b) => {
              const fr = m.fragments.find((f) => f.bubble === b.id && (f.guess || f.disputed))!;
              return (
                <div key={`g-${b.id}`} className={`guess-ask${fr.disputed ? ' disputed' : ''}`}>
                  <span>
                    <b>?</b>
                    {fr.disputed
                      ? t(`Ты сказал, что к «${b.title}» это не относится. Перепривяжу.`, `You said this is not about “${b.title}”. I will fix it.`)
                      : t(`К «${b.title}» я это отнёс по догадке${typeof fr.guess === 'string' ? `: ${fr.guess}` : ''}. Верно?`, `I guessed this belongs to “${b.title}”${typeof fr.guess === 'string' ? `: ${fr.guess}` : ''}. Right?`)}
                  </span>
                  {!fr.disputed && (
                    <span className="guess-btns">
                      <button onClick={() => void actions.guess({ kind: 'fragment', message: m.id, bubble: b.id, ok: true })}>{t('Да, верно', 'Yes')}</button>
                      <button onClick={() => void actions.guess({ kind: 'fragment', message: m.id, bubble: b.id, ok: false })}>{t('Нет, не туда', 'No')}</button>
                    </span>
                  )}
                </div>
              );
            })}
          <p className="rail-note">{t('Серым остались связки и повторы — в них нет отдельной просьбы.', 'Grey text is filler and repetition — no separate request there.')}</p>
        </aside>
      </div>
    </article>
  );
}
