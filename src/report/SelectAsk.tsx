import { useEffect, useRef, useState, type RefObject } from 'react';
import { useT } from '../store';
import { Icon } from '../ui/Icon';

/* Выделил слова в отчёте — над ними маленькая полоска из двух значков (пузырь ask-selected, за флагом ?try=ask-selected):
   «Спросить» — слова и часть встают в поле «Разговора», вопрос уходит комментарием к этой части с цитатой;
   «Цитировать» — слова встают текстом в поле ввода. Как «Ask in side chat | Quote» в приложении Claude.
   Полоска живёт внутри самого отчёта (координаты от его угла): отчёт стоит на месте, а вынесенная наружу полоска
   ловила бы щелчки, которые закрывают отчёт. */

/** Цитата длиннее — обрезается: Claude хватает начала, а поле не раздувается. */
export const QUOTE_MAX = 600;

type Sel = { text: string; blockId?: string; x: number; y: number; below: boolean };

export function SelectAsk({ root, onAsk, onQuote }: { root: RefObject<HTMLElement | null>; onAsk: (quote: string, blockId?: string) => void; onQuote: (quote: string) => void }) {
  const t = useT();
  const [sel, setSel] = useState<Sel | null>(null);
  const open = useRef(false);
  open.current = !!sel;

  useEffect(() => {
    const read = () => {
      const host = root.current;
      const s = window.getSelection();
      if (!host || !s || s.isCollapsed || !s.rangeCount) return setSel(null);
      const range = s.getRangeAt(0);
      // текст выделения браузер иногда отдаёт пустым (вкладка не на виду) — тогда берём слова прямо из выделенного куска
      const text = (String(s).trim() || range.toString()).replace(/\s+/g, ' ').trim();
      const at = range.commonAncestorContainer;
      const el = (at.nodeType === 1 ? at : at.parentElement) as HTMLElement | null;
      // только внутри отчёта и не в полях ввода: там выделяют, чтобы править свой текст
      if (!text || !el || !host.contains(el) || el.closest('textarea, input, .composer, .sel-ask, [contenteditable]')) return setSel(null);
      const r = range.getBoundingClientRect();
      const box = host.getBoundingClientRect();
      if (!r.width && !r.height) return setSel(null);
      // часть, к которой относятся слова: начало выделения; вне частей (шапка, ответы Claude) — без части
      const start = (range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement) as HTMLElement | null;
      const blockId = start?.closest<HTMLElement>('[data-block]')?.dataset.block || undefined;
      // над словами; у верхнего края отчёта места нет — под ними
      const below = r.top - box.top < 46;
      const x = Math.max(40, Math.min(box.width - 40, r.left - box.left + r.width / 2));
      setSel({ text: text.slice(0, QUOTE_MAX), blockId, x, y: below ? r.bottom - box.top + 6 : r.top - box.top - 6, below });
    };
    // выделение мышью — по отпусканию кнопки (пока тянешь, полоска не дёргается); с клавиатуры — по Shift+стрелкам
    const onUp = (e: Event) => {
      if ((e.target as HTMLElement | null)?.closest?.('.sel-ask')) return;
      window.setTimeout(read, 0);
    };
    // Esc при полоске прячет полоску, а не закрывает весь отчёт
    const onEsc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !open.current) return;
      e.stopPropagation();
      setSel(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.shiftKey && e.key.startsWith('Arrow')) window.setTimeout(read, 0);
    };
    // выделение пропало (щелчок мимо, новый отчёт) — полоска уходит
    const onChange = () => {
      const s = window.getSelection();
      if (!s || s.isCollapsed) setSel(null);
    };
    // отчёт листается — слова уезжают, полоска за ними не гонится: прячем
    const onScroll = () => setSel(null);
    document.addEventListener('mouseup', onUp);
    document.addEventListener('keyup', onKey);
    window.addEventListener('keydown', onEsc, true);
    document.addEventListener('selectionchange', onChange);
    const host = root.current;
    host?.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('mouseup', onUp);
      document.removeEventListener('keyup', onKey);
      window.removeEventListener('keydown', onEsc, true);
      document.removeEventListener('selectionchange', onChange);
      host?.removeEventListener('scroll', onScroll, true);
    };
  }, [root]);

  if (!sel) return null;
  const done = () => {
    window.getSelection()?.removeAllRanges();
    setSel(null);
  };
  return (
    <div
      className={`sel-ask${sel.below ? ' is-below' : ''}`}
      style={{ left: sel.x, top: sel.y }}
      // щелчок по значку не снимает выделение и не раскрывает часть под полоской
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => e.stopPropagation()}
    >
      <button
        aria-label={t('Спросить', 'Ask')}
        title={t('Спросить про эти слова', 'Ask about these words')}
        onClick={() => {
          onAsk(sel.text, sel.blockId);
          done();
        }}
      >
        <Icon name="comment" size={16} />
      </button>
      <i />
      <button
        aria-label={t('Цитировать', 'Quote')}
        title={t('Цитировать в поле ввода', 'Quote in the message box')}
        onClick={() => {
          onQuote(sel.text);
          done();
        }}
      >
        <Icon name="quote" size={16} />
      </button>
    </div>
  );
}
