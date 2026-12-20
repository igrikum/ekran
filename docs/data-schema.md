# Схема данных

Источник правды — файлы в `screen/data/`. Базы данных нет. Точные типы — `src/types.ts`; проверка — `npm run check`.

```
screen/data/
  graph.json            пузыри, категории, связи, фокус дня
  messages/m-001.json   исходные сообщения дословно и их фрагменты
  reports/<id>.json     отчёт пузыря: массив блоков
  comments.json         комментарии пользователя и ответы Claude
  settings.json         подробность, тема, плотность, анимации, язык
  state.json            когда пользователь заходил в прошлый раз и когда открывал каждый пузырь
  archive.json          пузыри, сжатые командой `screen compact` (остаются на Изнанке)
  media/                картинки, видео, звук
```

## graph.json

```ts
interface Graph {
  version: number;
  project: { name: string; description?: string };
  updatedAt: string;                       // ISO
  focus?: { id: string; at: string } | null; // фокус дня
  categories: Category[];
  bubbles: Bubble[];
  links: Link[];
}
interface Category { id: string; title: string; titleEn?: string; hue: number; sub: string[]; maps?: string }
interface Bubble {
  id: string;
  title: string;            // до ~6 слов
  summary: string;          // одна строка
  category: string;         // id категории (вид работы)
  topic?: string;           // id темы проекта; ровно одна, если темы заведены
  sub?: string;             // подкатегория
  status: 'idea' | 'new' | 'working' | 'waiting' | 'done' | 'blocked'; // idea — на странице «Идеи», не на графе
  weight: 1 | 2 | 3 | 4 | 5; // масштаб задачи → размер пузыря
  createdAt: string; updatedAt: string;
  quote?: string;           // цитата просьбы для шапки отчёта
  needs?: string;           // что нужно от пользователя (waiting / blocked)
  pinned?: boolean;         // виджет: закреплённый пузырь
  pinAt?: { x: number; y: number }; // куда виджет перетащили: левый верхний угол в долях экрана; нет — колонка слева
  remind?: { at: string; who: 'me' | 'claude'; every?: 'day' | 'weekdays' | 'week' | 'month'; note?: string; setAt?: string;
             news?: boolean; newsFrom?: string }; // напоминание (решение 230); news — «Спрятать до…», вернуть раньше, если новое (решение 302)
  reminded?: { at: string; note?: string; before?: Status; early?: 'report' | 'reply' | 'status' }; // напоминание сработало
  due?: string;             // срок (решение 248): задачу не прячет, плашка считает дни
  goal?: string;           // шаг цели: id пузыря-цели (решение 239)
  step?: number;            // номер шага в цели (решение 257); нет — из хвоста id («goal-3»)
  autopilot?: { on: boolean; limit?: number; ran?: number; at?: string; finished?: string }; // у цели: автопилот по шагам
  demo?: boolean;           // придуманная задача
  archived?: { at: string; reason?: string; by?: 'user' | 'claude' }; // есть поле → пузырь на Изнанке
  history: { at: string; type: 'created' | 'status' | 'report' | 'note' | 'comment' | 'archived' | 'restored';
             from?: Status; to?: Status; note?: string; by?: 'user' | 'claude' }[];
}
// depends — «ждёт»: держит очередь. continues — «продолжение»: от новой задачи к той, из которой она выросла.
// part и related — старые виды; в проекте с темами их нет (screen topic init переводит их в continues).
interface Link { from: string; to: string; kind: 'depends' | 'continues' | 'part' | 'related' }
// Темы проекта (graph.topics) — о чём задачи. Если заведены, пузыри делятся на острова по bubble.topic, а не по category.
interface Topic { id: string; title: string; titleEn?: string; hue: number; about?: string }
```

`history` питает три вещи: утреннюю сводку (события позже прошлого визита, кроме сделанных самим пользователем), ползунок времени и хронологию. Поэтому каждую смену статуса нужно записывать событием с временем.

Пример пузыря:

```json
{
  "id": "morning",
  "title": "Утренняя сводка",
  "summary": "Открыл экран — и сразу видно, что готово, что ждёт тебя и что появилось.",
  "category": "design", "sub": "Интерфейс",
  "status": "done", "weight": 4,
  "createdAt": "2026-11-18T11:24:00+02:00", "updatedAt": "2026-11-18T12:05:00+02:00",
  "quote": "Я с утра просыпаюсь, смотрю, что ты со вчера наделал… А я-то уже и забыл, что просил.",
  "history": [
    { "at": "2026-11-18T11:24:00+02:00", "type": "created", "by": "claude" },
    { "at": "2026-11-18T11:30:00+02:00", "type": "status", "from": "new", "to": "working", "by": "claude" },
    { "at": "2026-11-18T12:05:00+02:00", "type": "status", "from": "working", "to": "done", "by": "claude" }
  ]
}
```

## messages/m-NNN.json

```ts
interface Message {
  id: string; at: string; source: 'voice' | 'text';
  text: string;                                  // дословно, без правок
  attachments?: { kind: 'image' | 'file'; note: string; src?: string }[];
  fragments: Fragment[];
}
// Либо точная цитата, либо якоря начала и конца — так не нужно считать позиции символов.
interface Fragment { bubble: string; quote?: string; from?: string; to?: string }
```

Фрагмент ищется в `text` как подстрока: `quote` целиком или от `from` до первого `to` после него. Строки должны совпадать с текстом символ в символ. Один пузырь может иметь много фрагментов в разных сообщениях. Текст без фрагмента показывается серым («связки и повторы»).

```json
{ "bubble": "comments", "quote": "Я по ним даю комментарии." }
{ "bubble": "morning", "from": "Ну, то есть, вот представь себе ситуацию.", "to": "Мне вот это вспоминать, оно сложно." }
```

## reports/<id>.json

```ts
interface Report {
  bubbleId: string;      // совпадает с именем файла
  form: 'visual' | 'process' | 'choice' | 'research' | 'fix' | 'numbers' | 'answer' | 'summary';
  tldr: string;          // итог одной фразой
  updatedAt: string;
  blocks: Block[];       // см. src/types.ts
}
```

У каждого блока есть `id`, `type`, необязательные `title` и `level` (`brief` | `normal` | `full`). Поля `changedAt` (когда блок последний раз менялся) и `addedAt` (когда появился) ставит команда `report`: по ним экран подсвечивает новое с прошлого захода пользователя. Руками их не писать. `under: "<id части>"` делает блок сноской под этой частью, `ask` — слова пользователя, на которые сноска отвечает. `to: ["c-…" | "m-…"]` — на какие его слова (комментарий или сообщение) отвечает часть: наведение на них в «Разговоре» подсвечивает её (пузырь one-answer-place). `prev: { at, block }` — как блок выглядел, когда пользователь читал его в прошлый раз (хранится при `--rewrite`). Пример:

```json
{
  "bubbleId": "comments", "form": "fix",
  "tldr": "Комментарий можно оставить к пузырю или к отдельному блоку.",
  "updatedAt": "2026-11-18T12:10:00+02:00",
  "blocks": [
    { "id": "b1", "type": "wasnow", "level": "brief", "was": "…", "now": "…", "why": "…" },
    { "id": "b2", "type": "diff", "title": "Что появляется в файле", "file": "screen/data/comments.json",
      "lines": [" [", "+  { \"id\": \"c-1\" }", " ]"] },
    { "id": "b3", "type": "files", "level": "full",
      "items": [{ "path": "server/screen-plugin.ts", "change": "added", "note": "запись в файлы" }] }
  ]
}
```

## comments.json

```ts
interface Comment {
  id: string; bubbleId: string;
  blockId?: string;      // комментарий к конкретному блоку
  answerTo?: string;     // ответ на вопрос из блока needs (id вопроса)
  author: 'user' | 'claude';
  text: string; at: string;
  read: boolean;         // для author: user — прочитал ли Claude
  replyTo?: string;      // id комментария, на который отвечает Claude
  files?: string[];      // файлы, прикреплённые в разговоре пузыря: media/<id пузыря>/<имя> (путь от media)
  quote?: string;        // слова из отчёта, про которые спросили (выделил и нажал «Спросить»), до 600 знаков
}
```

## settings.json и state.json

```json
{ "detail": "normal", "theme": "auto", "density": "normal", "motion": "auto", "lang": "ru" }
{ "lastVisit": "2026-11-18T11:02:00+02:00", "prevVisit": null, "acks": {} }
```

`content` (`ru` или `en`) — язык содержимого: на нём программа сама пишет на экран (уроки, вопросы плана и автопилота, пометки в истории) и говорит с Claude. Задаётся при первом запуске (`screen start --lang`). `lang` — только язык кнопок. Нет поля `content` — русский.

`unread` — пузыри, которые пользователь сам отметил непрочитанными (пункт меню пузыря): синяя точка стоит на них, пока он их не откроет. `lastVisit` обновляется, когда пользователь закрывает утреннюю сводку. `acks` — пузыри, на которых он нажал «Ок».

## Команды (`screen/tools/screen.mjs`)

Claude меняет данные только ими. Полный список с описанием — `screen help`: он печатается из самой программы и не отстаёт от неё (список здесь устаревал). Начало и конец задачи — `begin` и `finish`; для хуков — `prime`, `pulse`, `stop-check`, `now`, `helper`, `perm`, `limit`, `watch`.

Что выводится из данных и нигде не хранится:
- **«ход за Claude»** — пузырь в статусе `waiting`, на все вопросы которого (`needs`) есть комментарии пользователя с `answerTo`;
- **«можно брать»** — пузырь `new`, у которого все цели связей `depends` готовы или на Изнанке;
- **«новое»** — событие истории или комментарий Claude позже, чем `max(lastVisit, acks[id])`; `acks[id]` обновляется, когда пользователь открывает пузырь;
- **статус рядом со ссылкой на пузырь** и состояние пункта чек-листа, который целиком состоит из такой ссылки.

## Локальный API (middleware Vite, `server/screen-plugin.ts`)

- `GET /api/data` — все файлы одним снимком;
- `GET /media/<путь>` — файлы из `screen/data/media/`;
- `GET /api/events` — живой поток событий: данные поменялись;
- `POST /api/action` с телом `{ type, … }` — любое действие человека на экране (комментарий, ответ, статус, напоминание, срок, закрепление, группы, очередь, настройки…). Полный список — `switch (a.type)` в `server/screen-plugin.ts`;
- остальное (загрузка файлов, открыть файл или ссылку, лимиты, «Мой Claude», голос) — там же, по адресам `/api/…`.

Плагин следит за папкой и шлёт экрану событие `screen:data` — после любой правки файла интерфейс обновляется без перезагрузки. Записи атомарные: во временный файл и переименование.

## Адреса

`/#/` граф, `/#/list` список, `/#/board` канбан (задачи колонками), `/#/ideas` идеи, `/#/b/<id>` отчёт, `/#/inbox` входящие, `/#/back` Изнанка, `/#/back/b/<id>` отчёт на Изнанке.
Параметры для снимков: `?theme=dark|light`, `?k=1.7&at=<id>` (масштаб и центр), `?shot=1` (без анимаций и без сводки), `?summary=1`, `?stories=<n>`, `?detail=brief|normal|full`, `?group=date`, `?since=<ISO>`, `?lang=en`.

## Дополнение 18.11.2026

- Фрагмент сообщения и связь могут нести `guess` (`true` или строка «почему») — привязку Claude додумал; и `disputed: true` — пользователь сказал «нет», Claude должен исправить. Оба поля ставятся командами и кнопками экрана.
- `settings.bubbleSize`: `weight` (по умолчанию) или `links`.
- Копии данных лежат в домашней папке: `~/.ekran/backups/<имя>-<отпечаток>/`. Рядом с папкой данных — `.locks/` (замок записи). Внутри данных: `attached.json` и файл-обёртка `screen` — только у экрана, подключённого к проекту.

## Дополнение 18.11.2026: ярлыки и заходы

- У блока отчёта — необязательное поле `role` (словарь: `answer`, `look`, `change`, `numbers`, `options`, `steps`, `why`, `note`, `more`).
- У отчёта — необязательный журнал `log: [{ at, what, added: [id], changed: [id], rewrite? }]`: что Claude сделал в каждом заходе, какие части дописал и какие поправил. Пишет команда `report --what`. `dropped: [{ at, block }]` — убранные части, которые пользователь успел прочитать. `lastId` — последнее выданное имя части.
- У пузыря — `alarm: true`: программа сама нашла поломку (`screen selfcheck`); в истории такие записи идут с `by: "screen"`. Файл `attached.health.json` — когда была последняя перепроверка и что не прошло.
- Блок `art` — рисунок кодом: `src` (файл `.html` или `.svg` в media) или `html` (код в самом блоке), необязательный `caption`.
- У графа — необязательный `queue: [id]`: порядок новых задач, заданный явно (`screen queue`). И `order: {working|waiting|done: [id]}` — свой порядок карточек в колонке канбана и разделе списка (перенос мышью, `screen order`). У пузыря — `parallel: true`: задача никому не мешает. У сообщения — `via: "screen"`: сказано прямо на экране. Файл `attached.watch.json` — отметка сторожа (`pid`, `since`, `fired`, `woke`); в копии не входит.
- У пузыря — необязательное поле `lesson: 1|2|3`: это урок из обучения (кладёт `screen tutorial`). Урок закрывается без блока проверки.
- `state.json`: `seen: { <пузырь>: время }` — когда пользователь последний раз открывал пузырь. От этого момента считается «новое», и по нему же команда `report` решает, читал ли он часть.

## Дополнение 02.12.2026

- Блок `piece` — кусок Экрана в отчёте (решение 292): `bubbles: [id…]` — только эти пузыри тем же кодом, что на графе; или `part: "my-claude" | "brand" | "action-plate" | "action-plate-chat" | "audio-menu"` — окно «Мой Claude», панель «Claude сейчас», одна красная плашка «нужно твоё действие» (решение 350) или она же с просьбой написать в чате, без кнопки (решение 354), `"audio-menu"` — плеер со звуком и его меню по правой кнопке (пузырь `audio-menu`); необязательные `caption`, `height`.
- Правила пользователя лежат вне данных, в `~/.ekran/rules.json` (общие для всех проектов): `[{ text, quote?, at?, from?, pending?, iron? }]`. `pending` — предложено в подключённом проекте и ждёт его «да». `iron: { pattern, where?: ['report', 'code'], say? }` — железное правило (решение 304): Экран сам не пропускает текст, где находит `pattern`.
- Журнал ошибок лежит вне данных, в `~/.ekran/slips.json` (общий для всех проектов, решение 355): `{ slips: [{ id, at, kind?, none?, project, data, msg?, quote?, words?, bubble?, note? }], kinds: { "<вид в нижнем регистре>": { fixed: { at, rule? | code? | skip? } } } }`. `data` — папка данных Экрана, где записано (id пузырей в проектах повторяются). В сообщении пользователя: `upset: { words }` — хук нашёл слова о повторе; `slip: { kind, at }` или `{ none, at }` — чат записал ошибку или снял «не жалоба».
- Служебные отметки (в копию не входят): `attached.pulse.json` — какие повторяющиеся куски подсказки на сообщение и на каком сообщении показаны в последний раз (`{ n, seen }`); `attached.ideas.json` — уход за идеями (решение 293).
