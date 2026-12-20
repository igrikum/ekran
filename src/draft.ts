import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Черновики полей (решение 242, пользователь: «напишу в чат пузыря, закрою, вернусь — текста нет; это бесит»).
 * Всё, что человек начал писать, живёт, пока он сам не отправит или не сотрёт: закрыл окно, ушёл в другой пузырь,
 * перезагрузил страницу — текст на месте. Хранится в браузере этого человека (localStorage) и в памяти страницы,
 * если браузер хранить не даёт. Отправил — clear().
 */
const PREFIX = 'ekran:draft:';
const mem = new Map<string, string>();

function load<T>(key: string, empty: T): T {
  let raw = mem.get(key);
  if (raw == null) {
    try {
      raw = localStorage.getItem(PREFIX + key) ?? undefined;
    } catch {
      /* браузер не даёт хранить — живём в памяти */
    }
  }
  if (raw == null) return empty;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return empty;
  }
}

function save<T>(key: string, value: T, empty: T) {
  const raw = JSON.stringify(value);
  const blank = raw === JSON.stringify(empty);
  if (blank) mem.delete(key);
  else mem.set(key, raw);
  try {
    if (blank) localStorage.removeItem(PREFIX + key);
    else localStorage.setItem(PREFIX + key, raw);
  } catch {
    /* браузер не даёт хранить — останется в памяти до перезагрузки */
  }
}

/** Как useState, только значение переживает закрытие поля и перезагрузку. key = null — обычное поле без черновика. */
export function useDraft<T>(key: string | null, empty: T): [T, (v: T | ((p: T) => T)) => void, () => void] {
  const [value, setValue] = useState<T>(() => (key ? load(key, empty) : empty));
  const keyRef = useRef(key);
  // поле показывает другой пузырь — подставляем его черновик
  useEffect(() => {
    if (keyRef.current === key) return;
    keyRef.current = key;
    setValue(key ? load(key, empty) : empty);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const set = useCallback(
    (v: T | ((p: T) => T)) => {
      setValue((prev) => {
        const next = typeof v === 'function' ? (v as (p: T) => T)(prev) : v;
        if (keyRef.current) save(keyRef.current, next, empty);
        return next;
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const clear = useCallback(() => set(empty), [set, empty]);
  return [value, set, clear];
}

/** Положить значение в черновик поля, которого сейчас нет на экране: откроется пузырь — поле уже в этом виде
 *  (вариант «Поправить» в списке или на графе открывает отчёт с полем «что поменять», пузырь logic-audit-3). */
export function putDraft<T>(key: string, value: T, empty: T) {
  save(key, value, empty);
}

/** Дописать текст в черновик поля, которого сейчас нет на экране (например, расшифровка микрофона пришла,
 *  когда пузырь уже закрыли): вернулся в пузырь — текст в поле. */
export function appendDraft(key: string, text: string) {
  const prev = load<string>(key, '');
  const next = prev.trim() ? `${prev.replace(/\s*$/, '')} ${text}` : text;
  save(key, next, '');
}
