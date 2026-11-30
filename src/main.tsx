import { createRoot } from 'react-dom/client';
import { MotionConfig } from 'motion/react';
import './styles.css';
import { App } from './App';
import { reducedMotion, set, useStore } from './store';
import { Boundary } from './ui/Boundary';

// Журнал ошибок страницы: window.__screenErrors — чтобы их можно было проверить после любого сценария.
const errors: string[] = ((window as unknown as { __screenErrors?: string[] }).__screenErrors ??= []);
if (!(window as unknown as { __screenErrorsOn?: boolean }).__screenErrorsOn) {
  (window as unknown as { __screenErrorsOn?: boolean }).__screenErrorsOn = true;
  // Число ошибок дублируется в атрибут страницы: автоматическая проверка (npm run smoke) читает его из разметки.
  const note = (text: string) => {
    errors.push(text);
    document.documentElement.dataset.errors = String(errors.length);
    document.documentElement.dataset.lastError = text.slice(0, 200);
  };
  document.documentElement.dataset.errors = String(errors.length);
  window.addEventListener('error', (e) => note(String(e.message)));
  window.addEventListener('unhandledrejection', (e) => {
    const r = (e as PromiseRejectionEvent).reason as { name?: string; message?: string } | undefined;
    // отказ сервера по делу — не поломка: говорим человеку плашкой, почему кнопка не сработала (раньше молчала)
    if (r?.name === 'Refused') {
      e.preventDefault();
      const text = String(r.message ?? '');
      set((s) => ({ toast: { text: text.charAt(0).toUpperCase() + text.slice(1), undo: false, n: (s.toast?.n ?? 0) + 1 } }));
      return;
    }
    note(`unhandled: ${String(r)}`);
  });
  const original = console.error.bind(console);
  console.error = (...args: unknown[]) => {
    note(args.map(String).join(' ').slice(0, 300));
    original(...args);
  };
}

function Root() {
  const reduced = useStore(reducedMotion);
  const en = useStore((s) => s.settings.lang) === 'en';
  return (
    <MotionConfig reducedMotion={reduced ? 'always' : 'never'}>
      {/* Последний рубеж: если упало что-то вне отчётов, вместо белого экрана — понятные слова и кнопка. */}
      <Boundary
        fallback={(error) => (
          <div className="crash" role="alert">
            <h1>{en ? 'The screen stumbled' : 'Экран споткнулся'}</h1>
            <p>{en ? 'Your tasks and reports are safe — this is a display error, not a data error.' : 'Твои задачи и отчёты целы — это ошибка показа, а не данных.'}</p>
            <button onClick={() => location.reload()}>{en ? 'Open again' : 'Открыть заново'}</button>
            <p className="crash-note">{en ? 'If it keeps happening, tell Claude: “the screen will not open”. For Claude: ' : 'Если повторяется, скажи Claude: «экран не открывается». Для него: '}{String(error.message).slice(0, 200)}</p>
          </div>
        )}
      >
        <App />
      </Boundary>
    </MotionConfig>
  );
}

// При горячей замене модулей корень переиспользуется, а не создаётся заново.
const w = window as unknown as { __screenRoot?: ReturnType<typeof createRoot> };
w.__screenRoot ??= createRoot(document.getElementById('root')!);
w.__screenRoot.render(<Root />);

