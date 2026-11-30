import { useEffect, useLayoutEffect, useRef, useState } from 'react';

/* Быстрая подпись к значку. Подсказка браузера (title) всплывает через секунду и мелко — пользователь просил быстрее.
   Одна общая подпись на весь экран: наведи на кнопку со значком — через четверть секунды под ней стекло с её названием.
   Свой title кнопки на время наведения прячем в data-tip, чтобы не всплывали две подписи. */
const SKIP = '.graph, .bubble, iframe, input, textarea, [contenteditable]';

export function Tip() {
  const [tip, setTip] = useState<{ text: string; x: number; y: number; below: boolean } | null>(null);
  const timer = useRef(0);
  const cur = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const restore = () => {
      const el = cur.current;
      if (el?.dataset.tip != null) {
        el.setAttribute('title', el.dataset.tip);
        delete el.dataset.tip;
      }
      cur.current = null;
    };
    const hide = () => {
      clearTimeout(timer.current);
      restore();
      setTip(null);
    };
    const over = (ev: PointerEvent) => {
      if (ev.pointerType !== 'mouse') return;
      const el = (ev.target as HTMLElement | null)?.closest<HTMLElement>('button[title], a[title], [role="button"][title]');
      if (!el || el === cur.current) return;
      if (el.closest(SKIP)) return;
      hide();
      const text = el.getAttribute('title')?.trim();
      if (!text) return;
      cur.current = el;
      el.dataset.tip = text;
      el.removeAttribute('title');
      timer.current = window.setTimeout(() => {
        if (cur.current !== el || !el.isConnected) return;
        const r = el.getBoundingClientRect();
        const below = r.top < 70 || r.bottom + 44 < window.innerHeight * 0.75;
        setTip({ text: text.replace(/\s{2,}/g, ' — '), x: r.left + r.width / 2, y: below ? r.bottom + 8 : r.top - 8, below });
      }, 250);
    };
    const out = (ev: PointerEvent) => {
      const el = cur.current;
      if (el && !el.contains(ev.relatedTarget as Node | null)) hide();
    };
    document.addEventListener('pointerover', over, true);
    document.addEventListener('pointerout', out, true);
    document.addEventListener('pointerdown', hide, true);
    // клавиша (Esc, Enter) может убрать кнопку из-под мыши — подпись к ней не должна остаться висеть
    document.addEventListener('keydown', hide, true);
    window.addEventListener('blur', hide);
    return () => {
      document.removeEventListener('pointerover', over, true);
      document.removeEventListener('pointerout', out, true);
      document.removeEventListener('pointerdown', hide, true);
      document.removeEventListener('keydown', hide, true);
      window.removeEventListener('blur', hide);
      hide();
    };
  }, []);
  return tip ? <TipBox {...tip} /> : null;
}

/** Плашка встаёт по центру кнопки, но не выходит за край окна: у кнопок в углу она сдвигается внутрь. */
function TipBox({ text, x, y, below }: { text: string; x: number; y: number; below: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [left, setLeft] = useState(x);
  useLayoutEffect(() => {
    const w = ref.current?.offsetWidth ?? 0;
    setLeft(Math.min(window.innerWidth - 10 - w / 2, Math.max(10 + w / 2, x)));
  }, [x, text]);
  return (
    <div ref={ref} className={`tip glass${below ? '' : ' up'}`} role="tooltip" style={{ left, top: y }}>
      {text}
    </div>
  );
}
