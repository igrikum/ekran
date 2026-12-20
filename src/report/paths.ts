/**
 * Голые пути к файлам в тексте отчёта (пузырь file-path-links, журнал проекта 19.12.2026):
 * «смотри Aurelia/06_Edit/sound/take_final.mp3» без обратных кавычек стоял простым текстом.
 * Здесь только поиск кандидатов: есть папка и расширение, без пробелов. Есть ли такой файл в папке проекта — решает сервер;
 * нет — путь остаётся обычным текстом.
 */

// Кусок пути: буквы любого языка, цифры и привычные знаки имён файлов; «…» — тоже (так пишут сокращённые имена).
const SEG = String.raw`[\p{L}\p{N}_.@+\-…]+`;
// Начало: ~/, ./, ../ или / (абсолютный); потом хотя бы одна папка и имя с расширением (расширение начинается с буквы: «1/2.5» — не путь);
// :12 или :12:5 — строка в файле. До и после — не буква и не часть пути: из середины слова или адреса не выкусываем.
const BARE = new RegExp(
  String.raw`(?<![\p{L}\p{N}_/.\\@+\-…~])(?:~\/|\.{1,2}\/|\/)?${SEG}(?:\/${SEG})*\/${SEG}\.\p{L}[\p{L}\p{N}]{0,7}(?::\d+(?::\d+)?)?(?![\p{L}\p{N}_/\\@+\-])`,
  'gu',
);

export type Piece = { text: string; path?: false } | { text: string; path: true };

/** Разбивает простой текст на куски: обычный текст и кандидаты в пути. Точка в конце предложения к пути не прилипает. */
export function splitBarePaths(text: string): Piece[] {
  const out: Piece[] = [];
  if (!text || !text.includes('/')) return [{ text }];
  let last = 0;
  BARE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = BARE.exec(text))) {
    const tok = m[0];
    if (tok.length < 5 || tok.length > 400 || /\/\//.test(tok)) continue;
    if (m.index > last) out.push({ text: text.slice(last, m.index) });
    out.push({ text: tok, path: true });
    last = m.index + tok.length;
    BARE.lastIndex = last;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out.length ? out : [{ text }];
}
