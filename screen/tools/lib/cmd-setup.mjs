/**
 * Команды Экрана: help, start, tutorial, init, backup, backups, restore-backup, doctor, guide.
 * Часть screen.mjs (разрезан 20.12.2026, шаг 6 главного ремонта): точка входа — screen/tools/screen.mjs.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { SCHEMA, backupRoot, backupsSize, dataVersion, listBackups, lockInfo, restoreBackup, snapshot } from '../safety.mjs';
import { DATA, F, ROOT, URL_BASE } from './paths.mjs';
import { defaultLang, fail, need, now, read, screenLang, T, Ts, when, write } from './core.mjs';
import { cleanHue, DEFAULT_CATEGORIES, KINDS, STATUS } from './vocab.mjs';
import { loadGraph } from './graph.mjs';
import { MARK, ourHooks, whatsNew } from './release.mjs';
import { validate } from './report.mjs';
import { helpDevOn } from './obey.mjs';
import { wakeOn, watchAlive, watchHow, watchOk } from './chats.mjs';
import { graphLost, hasAnyData, helpText, LOST, putLessons } from './setup.mjs';

export const setupCommands = {
  help({ pos } = { pos: [] }) {
    const full = `screen — команды Экрана Claude

Читать
  prime                       сводка графа для начала сессии
  ready                       что можно делать сейчас
  list [--back] [--all]       пузыри (лицевая сторона / Изнанка / всё)
  show <id>                   пузырь целиком: история, связи, комментарии, блоки отчёта
  check [--all]               проверить данные (--all — строка на каждое сообщение)
  query "слова" [--n 5]        найти пузыри по словам: итог, статус, что ждёт, соседи — вместо чтения всего подряд
  path <откуда> <куда>         цепочка связей между двумя пузырями
  hubs [--n 8]                самые связанные пузыри
  chats [<id>] [--done] [--all] прошлые разговоры проекта с Claude — разложить их пузырями
  plan <id> "шаг 1" "шаг 2" … --risk "что может пойти не так" [--scene <файл.html>] [--tldr "…"]   план большой задачи на одобрение: шаги, строка риска и вопрос «Одобрить план?»
  memo <id> [find-cause|plan-steps|helper-per-step|check-before-done|off] [--step N]   памятка на пузыре (скиллы плагина из Superpowers): begin подбирает её сам; --step — на каком она шаге
  remind <id> "завтра 10:00" [--claude] [--every week] [--note "…"] [--news] | --off   напоминание на пузыре (тебе или Claude себе); --news — вернуть раньше, если по нему будет новое; remind tick — проверить сроки сейчас (сервер экрана и сторож зовут сами); --claude печатает задачу для приложения Claude (сработает и при закрытых чатах), remind <id> --app <задача> — запомнить её, remind run <id> <задача> — первая команда чата, который она начала
  goal <id> "Шаг: подробности" "…" … [--limit N] [--free 2,3] [--go "его слова"]   цель для автопилота: 2–10 пузырей-шагов цепочкой и вопрос «Запустить автопилот?»; --free — шаги, которые не ждут предыдущего: их отдаёшь помощникам одновременно (до трёх); --go — он уже сказал запускать: автопилот стартует сразу, без вопроса, его слова лягут в отчёт причиной
  due <id> "пт" | --off        срок, к которому успеть: задачу не прячет, плашка считает дни
  autopilot <цель> on|off [--limit N]   запустить автопилот (шаги идут сами по порядку) или поставить на паузу

Пузыри
  add <id> --title "…" --summary "…" --category <id> [--topic <тема>] [--from <id>] [--sub "…"] [--weight 1-5] [--quote "…"]
           [--status new] [--needs "…"] [--demo]
           --status idea — идея (страница «Идеи»): только когда пользователь сам сказал «запиши как идею» или нажал «В идеи». Своё предложение — пузырём на граф
  begin <id> [те же поля, что у add, для нового] [--msg m-xxx [--frag "…"]] [--idle]   начать задачу одной командой: пузырь, слова пользователя, «в работе», фокус
  finish <id> [<файл отчёта>|-] [--what "…"] [--note "…"] [--needs "…" | --blocked "что мешает"] [--unverified "…"] [--no-picture "…"] [--plan-done | --plan-left "…"]   закончить одной командой: отчёт, статус (done, с --needs — waiting), проверка
  set <id> [--title …] [--summary …] [--category …] [--sub …] [--weight …] [--quote …] [--needs …] [--pin] [--unpin]
  status <id> <${STATUS.join('|')}> [--note "…"] [--needs "…"] [--unverified "почему"] [--no-buttons "почему"]   (waiting — только когда в отчёте есть вопрос с кнопками)
           done требует отчёта с блоком «Что проверено и как» (checklist, хотя бы один сделанный пункт); форма answer — без него
           new --waits "чего ждём" — ждёт внешнего (генерацию, лимит сервиса): номера в очереди нет, сторож не будит; просто «отложил» — new без --waits
  note <id> "текст"           запись в историю без смены статуса
  link <откуда> <куда> <${KINDS.join('|')}> [--guess]     unlink <откуда> <куда>      (--guess — связь додумана)
  claude-news [check|digest|apply|help]   что нового в Claude (только материнский Экран): раз в сутки сама проверяет версии на Mac и заводит пузырь; digest — твоя выжимка и предложения; подробно: claude-news help
  ideas [tidy|week|rebuild|keep <идея> <пузырь>]   идеи (страница «Идеи»): возраст и что на разбор; tidy — старые (30 дней) на Изнанку и ответы карточки недели; week — «Три идеи недели» сейчас; rebuild — пересобрать открытую карточку недели; keep — «это не повтор»
  archive <id> [--reason "…"]  убрать на Изнанку (только отменённое и устаревшее; готовое принимает пользователь)
  restore <id>                вернуть с Изнанки (в том числе из archive.json); готовая возвращается готовой
  focus <id|none>             фокус дня
  attach-check <пузырь> | again    сверка правил проекта и экрана после подключения сделана (итог — в пузыре); again — назначить заново
  feedback "что не так" [--quote "слова пользователя"]   замечание о самой программе: само придёт туда, где её делают (список: feedback list)
  feedback "…" --kind question|error|tune   журнал разработчику, тихо, только о программе: question — что было непонятно в программе,
                                 error — справка или правила не сходятся с тем, как программа работает, tune — что человек настроил под себя.
                                 Копится с пожеланиями, уходит при обновлении. Выключено «Помогать разработчику» в настройках — не пишется
  feedback pack [--out <файл>]   пожелания, оставленные кнопкой на экране, — разработчику сейчас (иначе уходят при update --all)
  feedback import <файл>         файл пожеланий от человека с архивом — во «Входящие»
  topic [list] | init <файл> | add <id> --title "…" [--hue N --about "…"] | set <id> … | drop <id>   темы проекта: о чём задачи
  category [rename <id> <новый id> --title "…" --title-en "…"]   виды работы (разработка, дизайн…)
  category hue <id> <0-360>    цвет темы (грязные оливковые полосы 60–79 и 93–117 сдвигаются; золотой 80–92 можно)

Сообщения
  message <файл|-> [--source voice|text] [--attach "описание вложения"]   → печатает id (обычно не нужна: сообщение сохраняет хук)
  question <пузырь> <id вопроса> keep|drop|later --why "…"   пользователь написал, не ответив на вопрос: keep — всё ещё нужен (снова над полем, с причиной), drop — неактуален
  templates [--days N] [--json]          шаблоны отчёта по формам и советы: новая форма, шаблон получше
  nobubble <id сообщения> "почему"      сообщению не нужен пузырь
  feedback "…" --msg <id сообщения>      «без пузыря, сразу разработчику»: записать разработчику и отметить сообщение
  skills [--all] [--json]     кандидаты в скиллы: дела, которые повторились 3 раза и больше в этом экране и подключённых проектах (проекты только читаются)
  skills add <№|ключ…> [--like "слова"] [--ids место/id,…] [--drop место/id,…] [--label …] [--draft SKILL.md] [--web "english words" | --no-web]   пузырь «Кандидат в скилл»: сначала сам ищет готовое (GitHub, маркетплейсы), рисунок и вопрос
  skills web <пузырь> [--web "слова"]   повторить поиск готового в пузыре кандидата
  skills draft <пузырь> <SKILL.md> | skip <№|ключ> --why "…" | used | auto   черновик в пузырь; «не одно дело»; когда пользовались своими скиллами; что кладёт update --all
  obey [--into <пузырь>] [--days N] [--dry] [--json]   обход «слушаются ли проекты»: ищет в отчётах всех проектов нарушения правил пользователя; замечание — в Экран проекта (его сводка), новое — во «Входящие» здесь; --into — таблица в отчёт пузыря (запоминается)
  drop-message <id> "почему"          убрать из «Входящих» то, что сохранилось по ошибке (не слова пользователя)
  fragment <id сообщения> <пузырь> --quote "точная цитата"  |  --from "начало" --to "конец" [--guess "почему"]
           --guess — привязку я додумал: на экране она со знаком вопроса, пока пользователь не скажет «да»
           --same "почему" — длинное новое сообщение всё же продолжает задачу, которую ведёт отдельный чат (иначе — свой пузырь)
  unfragment <id сообщения> <пузырь> [--quote "начало"]     убрать неверную привязку
  confirm fragment <id сообщения> <пузырь> | confirm link <откуда> <куда>     снять знак вопроса

Комментарии
  comment <пузырь> "текст" [--reply <id комментария>] [--block b1]        ответ Claude — дописью в отчёт (в «Разговор» Claude не пишет): с --reply его слова и связь to, место — его часть; исходный помечен прочитанным
  comment <пузырь> "текст" --user --via-chat [--block b1] [--answer <id вопроса>]   слова пользователя, сказанные в чате
  comment <пузырь> --from <id комментария> --answer <id вопроса>[,<id>…|all]   его комментарий на экране и есть ответ: закрыть им вопрос (один или несколько)
  comment-mine <id комментария> "почему"   исправить ошибку: записанное от пользователя по ошибке — на самом деле слова Claude
  read <id комментария…>      пометить прочитанными без ответа

Отчёты
  report <пузырь> <файл.json|->   проверить и записать отчёт (без bubbleId и updatedAt — подставятся)
      --what "…"      отчёт уже был: одной фразой, что изменилось в этом заходе (обязательно)
      --many-compare "почему"   вторая доска сравнения в отчёте — только другой кадр; вырезки той же картинки (лицо, руки) не кладутся
      --not-crop "почему"       на доске сравнения только целые кадры: вырезку программа не пишет; место — "focus": {"x", "y", "w", "h"} в долях кадра
      файл без blocks — дополнение: {"tldr": "…", "add": [{"under": "b2", "ask": "слова пользователя", "type": "text", "md": "…"}, {"after": "b3", …}], "edit": [{"id": "b4", …}], "drop": ["b5"]}
                      старые части остаются как были; «under» — сноска под частью, «after» — новая часть после неё. Имена частей: show <пузырь>
      --long "…"      на виду больше трёх частей или 700 знаков — только с причиной; обычно лишнее сворачивается ("role": "more")
      --rewrite "…"   без него нельзя менять и убирать части, которые пользователь уже читал; причина покажется на экране
      --same-task "…"   вопрос «а ещё сделать X?» о деле, о котором пользователь здесь не просил, не записывается — это новый пузырь (add --from); флаг — если без ответа эту задачу не сделать
                               отчёт уже был — нужна фраза --what "что изменилось в этом заходе"; итог (tldr) до 220 знаков

Обслуживание
  reached <id> --in "<проект>" "что увидел там"   «дошло до тебя»: жалоба из проекта проверена в нём после выпуска (до этого «готово» — «починено здесь»)
  slip "<вид ошибки>" --msg m-xxx --bubble <id> | none --msg|--bubble --why "…" | fixed "<вид>" --rule <№>|--code "…"|--skip "…" | list   журнал ошибок: на что пользователь ругался («опять», «Доделать»); тот же вид второй раз — пузырь «Сделать проверкой?»
  rule [add "…" --quote "слова" | drop <№> | set <№> "…" | iron <№> --pattern "…" [--say "…"] [--off]]   правила пользователя: его замечания, общие для всех проектов. На экране видны в настройках; железное (iron) проверяет сам Экран
  queue [<id> <id> …] [--clear]   очередь новых задач: показать или задать порядок. Место в очереди пользователь видит цифрой на пузыре
  order <working|waiting|done> [<id> …] [--clear]   свой порядок колонки канбана и раздела списка: показать или задать (первые — сверху). Очередь — screen queue
  move <id> --to <проект> [--as <id>] [--topic …] [--category …]   перенести пузырь с отчётом, картинками и комментариями в Экран другого проекта; здесь он уйдёт на Изнанку с пометкой, куда переехал
  selfcheck                      перепроверка: программа сама пробует свои команды, данные и страницы; не прошло — красный пузырь первым в очереди
  watch [--quiet <сек>] [--timeout <сек>] [--rewake]   сторож: ждёт действия пользователя на экране, печатает его и выходит. Действия подряд — одной пачкой: ждёт --quiet (60) секунд тишины после последнего; ответил на все вопросы, поломка, лимит — через 6 секунд; не дольше 3 минут. Обычно его держит хук конца хода (--rewake, решение 305); руками — в фоне
  wake [on|off]                 включить или выключить «Экран отвечает сам» (без слова — показать, как сейчас)
  start [--name "…"] [--empty]   первый запуск после распаковки: пустой экран со стандартными темами и тремя уроками
  tutorial [--remove]           положить на экран три пузыря-урока (или начать их заново); --remove — убрать
  export [--out <файл.zip>] [--dirty] [--lang en]   собрать программу в архив для другого человека: без данных, истории и личных заметок (по умолчанию — на рабочий стол); --lang en — копия с английскими правилами
  init --name "…" [--description "…"] --categories <файл.json>   новый экран для другого проекта (нужен SCREEN_DATA=screen/workspaces/<имя>)
  backup ["зачем"]             сделать копию данных сейчас (сама делается перед записью, не чаще раза в 10 минут)
  backups                      список копий
  restore-backup <метка>       вернуть данные из копии (нынешнее состояние тоже сохранится копией)
  doctor                       здоровье экрана: версия данных, целостность, копии, замок, хуки
  attach <папка проекта> [--strict] [--live]   подключить экран другого проекта: 4 хука в его .claude/settings.local.json (нужен SCREEN_DATA).
                               Программа берётся с полки версий; --live — прямо из рабочей папки
  detach [папка проекта]       снять: убрать только своё (хуки, разрешение, короткую команду, запуск), данные оставить
  plugin-on --project <папка>  включить экран в проекте из плагина Claude Code (зовёт ekran start; docs/plugin.md)
  publish [--note "что нового"]  положить нынешнюю программу на полку версий (только из рабочей папки; нужны записанные правки и самопроверка; --note — что нового простыми словами через «;»)
  versions                     что лежит на полке и какая версия стоит на этом экране
  usage [--days 7] | clear     как пользовались экраном: сводка журнала действий (без текста, только на этом компьютере)
  limits [--fresh] [--json]    сколько лимитов Claude берёт сам Экран: сегодня и за 7 дней, по журналам разговоров этого проекта (считается не чаще раза в 10 минут; --fresh — сейчас)
  interrupt --hook             ты нажал «стоп»: хук Interrupt возвращает задачу этого чата в очередь, гасит его строку и отпускает сторожа
  limit [--hook | clear]       лимит Claude кончился посреди работы: хук StopFailure пишет «продолжу в 18:05», сторож будит чат после сброса
  claude-usage [-]             точные цифры для «Мой Claude»: «-» — ответ get_usage приложения Claude из stdin (проценты лимитов и состав окна)
  statusline on | off          строка состояния Claude Code в терминале сама приносит проценты лимитов (меняет только statusLine в ~/.claude/settings.json)
  perm [clear]                 чат ждёт разрешения: плашка на экране (ставит хук Notification, снимает следующее действие)
  now [clear]                  что Claude делает прямо сейчас (строка под пузырём в работе); clear — убрать
  chat <пузырь> [--title …] | off | list   отдельный чат ведёт пузырь: значок и своя строка на экране (первой командой в отдельном чате)
  chat link <пузырь> <local_…> [--title …] | forget <local_…>   главный чат запомнил отдельный чат пузыря (уберёт его в архив, когда пузырь примут) или забыл
  helper list | clear          помощники Claude, которые сейчас работают (значок на пузыре); clear — если значок завис
  upgrade [архив.zip | --github] [--force]   копия у друга: обновиться из нового архива или сразу с GitHub (--github). Сам ставит только архив из папки экрана; найденные в «Загрузках» и на столе показывает списком. Старую или ту же версию — только с --force
  update [vN] [--back|--live]  подключённый экран: взять последнюю версию с полки (или названную, прошлую, рабочую папку)
  update --all                 то же для всех подключённых проектов разом (проекты на паузе пропускает)
  pause [<проект>] [--off]     проект на паузе: экран в нём остаётся на своей версии, update --all его не трогает; без имени — кто на паузе; --off — снять
  pause <проект> --forget      убрать из общего списка экранов удалённый проект (его папки больше нет)
  serve                        запустить экран подключённого проекта из терминала (как кнопка в панели)
  guide [widget|all]           правила Экрана для чата подключённого проекта (о виджете — guide widget)
  media <файл> [--as имя]      положить картинку, видео или звук в данные экрана (клоном, большой — жёсткой ссылкой; размер не ограничен, не сжимай) и получить имя для отчёта
  media --back [имя]           вернуть файлы отчётов, убранные из media руками, из их исходников
  compact [--days 14] [--dry]   пузыри, которые лежат на Изнанке дольше N дней, уезжают в archive.json
  pulse, stop-check            для хуков Claude Code (.claude/settings.json)
  codex                        Экран для Codex (OpenAI): AGENTS.md и .codex/hooks.json; хуки человек разрешает один раз
  antigravity                  Экран для Antigravity (Google): AGENTS.md, .agents/rules/ekran.md и .agents/hooks.json`;
    console.log(helpText(full, pos?.[0]));
  },

  /** Первый запуск: программу распаковали, данных ещё нет. Создаёт пустой экран со стандартными темами и тремя уроками. */
  start({ opt }) {
    if (process.env.SCREEN_DATA) fail('start — для основного экрана. Экран другого проекта создаёт init.');
    if (fs.existsSync(F.graph)) fail('экран уже создан. Показать уроки ещё раз: screen tutorial');
    if (hasAnyData()) fail(LOST());
    const at = now();
    if (opt.lang != null && !['ru', 'en'].includes(opt.lang)) fail('язык экрана: --lang ru или --lang en');
    // Язык экрана — тот, на котором человек пишет: его называет Claude (--lang). Не назвал — язык этой копии программы.
    const lang = opt.lang ?? defaultLang();
    const en = lang === 'en';
    const name = typeof opt.name === 'string' ? opt.name : en ? 'My project' : 'Мой проект';
    for (const d of [F.messages, F.reports, F.media]) fs.mkdirSync(d, { recursive: true });
    const g = { version: 1, project: { name, description: en ? 'Everything I ask Claude in this project' : 'Всё, о чём я прошу Claude в этом проекте' }, updatedAt: at, focus: null, categories: DEFAULT_CATEGORIES.map(({ subEn, ...c }) => (en ? { ...c, title: c.titleEn, sub: subEn } : { ...c })), bubbles: [], links: [] };
    write(F.comments, []);
    // новичку окно «Что нового» не нужно: всё и так новое, а поверх обучения оно мешает. Показывать — со следующей версии.
    const seenVersion = Math.max(0, ...whatsNew().map((e) => e.version));
    write(F.state, seenVersion ? { seenVersion } : {});
    write(F.settings, { detail: 'full', theme: 'light', density: 'airy', motion: 'auto', lang, content: lang });
    if (!opt.empty) putLessons(g, lang);
    write(F.graph, g);
    // Правила для Claude — на языке экрана: docs/<язык>/CLAUDE.md встаёт на место CLAUDE.md, прежний файл остаётся рядом (docs/<другой язык>/).
    // В рабочей папке разработчика этого не бывает: там экран уже создан, и start сюда не доходит.
    let rules = '';
    {
      const main = path.join(ROOT, 'CLAUDE.md');
      const want = path.join(ROOT, 'docs', lang, 'CLAUDE.md');
      const cur = fs.existsSync(main) ? fs.readFileSync(main, 'utf8') : '';
      if (fs.existsSync(want) && fs.readFileSync(want, 'utf8') !== cur) {
        const keep = path.join(ROOT, 'docs', en ? 'ru' : 'en', 'CLAUDE.md');
        if (cur && !fs.existsSync(keep)) {
          fs.mkdirSync(path.dirname(keep), { recursive: true });
          fs.writeFileSync(keep, cur);
        }
        fs.copyFileSync(want, main);
        rules = en ? 'The rules for Claude are now in English: CLAUDE.md was replaced (the Russian one is in docs/ru/CLAUDE.md). Re-read CLAUDE.md now, work by it from here on and write to the user in English.' : 'Правила для Claude теперь русские: CLAUDE.md заменён (английский лежит в docs/en/CLAUDE.md). Перечитай CLAUDE.md сейчас.';
      }
    }
    console.log(
      [
        en ? `the screen “${name}” is created: ${g.categories.length} topics${opt.empty ? '' : ', 3 lessons'}.` : `экран «${name}» создан: тем ${g.categories.length}${opt.empty ? '' : ', уроков 3'}.`,
        en ? `Next: open the screen (the “ekran” configuration in .claude/launch.json, or npm run dev → ${URL_BASE}) and tell the user to start with the bubble “Start with me”.` : `Дальше: открой экран (конфигурация «ekran» в .claude/launch.json или npm run dev → ${URL_BASE}) и скажи пользователю начать с пузыря «Начни с меня».`,
        en ? 'To rename the project, change it later in the user’s own words — the name is in the header of the screen.' : `Название проекта поменять: отредактируй его словами пользователя позже — оно в шапке экрана.`,
        ...(rules ? [rules] : []),
      ].join('\n'),
    );
  },

  /** Уроки: положить на экран (или начать заново) либо убрать. */
  tutorial({ opt }) {
    const g = loadGraph();
    if (opt.remove) {
      const at = now();
      const live = g.bubbles.filter((b) => b.lesson && !b.archived);
      for (const b of live) {
        b.archived = { at, by: 'claude', reason: T('Обучение убрано', 'Tutorial removed') };
        b.history.push({ at, type: 'archived', by: 'claude', note: T('Обучение убрано', 'Tutorial removed') });
      }
      g.updatedAt = at;
      write(F.graph, g);
      return console.log(live.length ? `обучение убрано: ${live.length} пузыря ушли на Изнанку. Вернуть: screen tutorial` : 'уроков на экране нет');
    }
    putLessons(g);
    write(F.graph, g);
    console.log(`обучение на экране: три урока, начать с «${screenLang() === 'en' ? 'Start with me' : 'Начни с меня'}» — ${URL_BASE}/#/b/lesson-1`);
  },

  init({ opt }) {
    if (!process.env.SCREEN_DATA) fail('init — только для второго экрана: задай SCREEN_DATA=screen/workspaces/<имя>. Основной экран уже создан.');
    if (fs.existsSync(F.graph)) fail(`${path.relative(ROOT, F.graph)} уже есть`);
    if (hasAnyData()) fail(LOST());
    const name = typeof opt.name === 'string' ? opt.name : fail('нужно --name "название проекта"');
    const cats = read(path.resolve(need(opt.categories === true ? undefined : opt.categories, '--categories <файл.json> со списком тем')), null);
    if (!Array.isArray(cats) || !cats.length) fail('файл тем: нужен список [{ id, title, titleEn, hue, sub[] }]');
    for (const c of cats) if (!/^[a-z][a-z0-9-]*$/.test(c.id ?? '') || !c.title || typeof c.hue !== 'number') fail(`тема ${JSON.stringify(c.id)}: нужны id латиницей, title и hue (0–360)`);
    const at = now();
    for (const c of cats) c.hue = cleanHue(c.hue);
    write(F.graph, { version: 1, project: { name, description: typeof opt.description === 'string' ? opt.description : '', ...(typeof opt.source === 'string' ? { source: opt.source } : {}) }, updatedAt: at, focus: null, categories: cats.map((c) => ({ sub: [], titleEn: c.title, ...c })), bubbles: [], links: [] });
    write(F.comments, []);
    // как у start: на новом экране старые заметки «Что нового» не показываются
    const seenVersion = Math.max(0, ...whatsNew().map((e) => e.version));
    write(F.state, seenVersion ? { seenVersion } : {});
    write(F.settings, { detail: 'full', theme: 'light', density: 'airy', motion: 'auto', lang: 'ru' });
    for (const d of [F.messages, F.reports, F.media]) fs.mkdirSync(d, { recursive: true });
    console.log(`экран «${name}» создан в ${path.relative(ROOT, DATA)}: тем ${cats.length}`);
  },

  /* ───────────── копии, проверка здоровья ───────────── */

  backup({ pos }) {
    const stamp = snapshot(DATA, { force: true, reason: pos.join(' ') || 'вручную' });
    console.log(stamp ? `копия сделана: ${stamp}` : 'копировать нечего: данных ещё нет');
  },

  backups() {
    const all = listBackups(DATA);
    if (!all.length) return console.log('копий пока нет. Первая появится перед следующей записью (или: screen backup)');
    for (const b of all.slice(-25)) console.log(`${b.stamp}  ${String(b.files ?? '?').padStart(4)} файлов  ${b.reason ?? ''}`);
    console.log(`\nвсего копий: ${all.length}, ${(backupsSize(DATA) / 1e6).toFixed(1)} МБ, ${backupRoot(DATA).replace(process.env.HOME ?? '\u0000', '~')}\nвернуть: screen restore-backup <метка>`);
  },

  'restore-backup'({ pos }) {
    const stamp = need(pos[0], 'метка копии (список: screen backups)');
    let r;
    try {
      r = restoreBackup(DATA, stamp);
    } catch (e) {
      fail(e.message);
    }
    console.log(`данные возвращены к ${stamp} (${r.files} файлов). Состояние до возврата сохранено копией ${r.before} — можно вернуть и его.`);
    const v = validate();
    console.log(v.problems.length ? `⚠ после возврата есть проблемы (${v.problems.length}): screen check` : 'Данные в порядке.');
  },

  doctor() {
    const out = [];
    const ok = (good, text) => out.push(`${good ? '✓' : '✗'} ${text}`);
    const ver = dataVersion(DATA);
    out.push(`папка данных: ${path.relative(ROOT, DATA) || DATA}`);
    if (graphLost()) out.push(`✗ ${LOST()}`);
    ok(ver != null, ver != null ? `данные есть, версия ${ver}; программа понимает версию ${SCHEMA}` : graphLost() ? 'главного файла нет' : 'данных нет (screen init)');
    // недописанные файлы от оборванной записи старше минуты никому не нужны — убираем
    let swept = 0;
    for (const d of [DATA, F.messages, F.reports])
      for (const f of fs.existsSync(d) ? fs.readdirSync(d).filter((x) => x.endsWith('.tmp')) : []) {
        try {
          if (Date.now() - fs.statSync(path.join(d, f)).mtimeMs > 60000) (fs.rmSync(path.join(d, f), { force: true }), swept++);
        } catch {
          /* файл уже убран */
        }
      }
    if (swept) out.push(`✓ убрал недописанные файлы от оборванной записи: ${swept}`);
    {
      let hl = null;
      try {
        hl = JSON.parse(fs.readFileSync(F.health, 'utf8'));
      } catch {
        hl = null;
      }
      ok(!hl || hl.ok, hl ? `перепроверка ${when(hl.at)}: ${hl.ok ? 'всё работает' : `не прошли — ${hl.failed.map((f) => f.name).join(', ')}`}` : 'перепроверка ещё не запускалась (screen selfcheck)');
    }
    ok(!wakeOn() || watchOk(), !wakeOn() ? 'сторож выключен (screen wake on — включить)' : watchAlive() ? 'сторож работает: экран будит чат' : watchOk() ? 'сторож запускается сам в конце хода (хук): экран будит чат' : `сторож не запущен. ${watchHow()}`);
    if (ver != null) ok(ver <= SCHEMA, ver <= SCHEMA ? 'версии сходятся — писать можно' : 'данные новее программы — запись остановлена');
    let v = null;
    try {
      v = ver != null ? validate() : null;
    } catch (e) {
      ok(false, `проверка данных упала: ${e.message}`);
    }
    if (v) ok(!v.problems.length, v.problems.length ? `данные повреждены: ${v.problems.length} проблем (screen check)` : `данные целы${v.warn.length ? `, замечаний ${v.warn.length}` : ''}`);
    const all = listBackups(DATA);
    const last = all[all.length - 1];
    ok(all.length > 0, all.length ? `копий ${all.length}, последняя ${last.stamp}, всего ${(backupsSize(DATA) / 1e6).toFixed(1)} МБ` : 'копий нет (screen backup)');
    const lock = lockInfo(DATA);
    ok(!lock || !lock.alive || lock.ageMs < 60000, lock ? `замок: ${lock.who ?? '?'}, ${Math.round((lock.ageMs ?? 0) / 1000)} с${lock.alive ? '' : ' — брошен, снимется сам'}` : 'замок свободен');
    const att = read(path.join(DATA, 'attached.json'), null);
    if (att) {
      const st = read(att.file, null);
      const n = JSON.stringify(st ?? {}).split(att.tag ?? MARK).length - 1;
      // четвёртый хук держит сторожа (решение 305); у подключённых раньше их три — сторожа там держит чат, переподключение (attach) добавит хук
      // полный набор — 10 (с 11.12.2026: помощники, строка «сейчас», лимит, окно разрешения); прежние 3–4 — обновление (update) поставит остальные
      const full = JSON.stringify(ourHooks('q', false, '#t#')).split('#t#').length - 1;
      ok(n === full || n === 4 || n === 3, `подключён к проекту ${att.project}: хуков Экрана ${n} из ${full}${n < full ? ' (update поставит остальные: помощники, строка «сейчас», лимит)' : ''}${att.soft ? ', мягкий режим' : ''}`);
    } else if (process.env.SCREEN_DATA) out.push('· к проекту не подключён (screen attach <папка проекта>)');
    else {
      const st = read(path.join(ROOT, '.claude', 'settings.json'), null);
      const n = ['SessionStart', 'UserPromptSubmit', 'Stop'].filter((e) => JSON.stringify(st?.hooks?.[e] ?? '').includes('screen.mjs')).length;
      ok(n === 3, `хуки основного экрана: ${n} из 3`);
    }
    // граница: программа под историей правок, данные — под копиями
    const git = (...a) => {
      try {
        return execFileSync('git', ['-C', ROOT, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
      } catch {
        return null;
      }
    };
    const pkg = read(path.join(ROOT, 'package.json'), {});
    const commits = git('rev-list', '--count', 'HEAD');
    if (commits == null) out.push(`· программа ${pkg.version ?? '?'}: истории правок нет (git не заведён)`);
    else {
      const dirty = (git('status', '--porcelain') ?? '').split('\n').filter(Boolean).length;
      ok(true, `программа ${pkg.version ?? '?'}: в истории правок ${commits} ${((n) => (n % 10 === 1 && n % 100 !== 11 ? 'запись' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? 'записи' : 'записей'))(+commits)}${dirty ? `, незаписанных правок ${dirty}` : ', всё записано'}`);
      const ignored = git('check-ignore', '-q', path.join('screen', 'data', 'graph.json')) != null;
      ok(ignored, ignored ? 'данные вне истории правок программы — их берегут копии' : 'данные попали в историю правок программы: проверь .gitignore');
    }
    out.push(`node ${process.version}`);
    console.log(out.join('\n'));
    if (out.some((l) => l.startsWith('✗'))) console.log('\nЧто делать: docs/recovery.md');
  },

  /** Полные правила Экрана для чата подключённого проекта (у него нет нашего CLAUDE.md). */
  guide({ pos } = { pos: [] }) {
    // на английском экране — английские правила (раньше guide всегда печатал русские, ревизия 02.12.2026)
    const en = Ts('ru', 'en') === 'en' && fs.existsSync(path.join(ROOT, 'docs', 'en', 'protocol-attached.md'));
    const full = fs.readFileSync(path.join(ROOT, 'docs', ...(en ? ['en'] : []), 'protocol-attached.md'), 'utf8');
    const att = read(path.join(DATA, 'attached.json'), null);
    const cmd = att?.cmd ?? 'screen';
    const put = (t) => t.replaceAll(en ? 'COMMAND' : 'КОМАНДА', cmd);
    // Правила читаются в начале каждого разговора и остаются в памяти чата. Раздел про виджет нужен редко —
    // он печатается отдельно: guide widget. Всё разом: guide all.
    const cut = (title) => {
      const a = full.indexOf(`\n## ${title}`);
      if (a < 0) return ['', full];
      const b = full.indexOf('\n## ', a + 4);
      return [full.slice(a + 1, b < 0 ? full.length : b + 1), full.slice(0, a + 1) + (b < 0 ? '' : full.slice(b + 1))];
    };
    const [widget, rest] = cut(en ? 'Widget' : 'Виджет');
    if (pos[0] === 'widget') return console.log(put(widget) || (en ? 'there is no widget section' : 'раздела о виджете нет'));
    const text =
      pos[0] === 'all' || !widget
        ? full
        : `${rest.trimEnd()}\n\n${en ? '## Widget\n\nThe user asks for a widget ("keep it at hand", "pin it") or you want to offer one — read this first: `COMMAND guide widget`.' : '## Виджет\n\nПользователь просит виджет («держи под рукой», «закрепи») или ты хочешь его предложить — сначала прочитай: `КОМАНДА guide widget`.'}\n`;
    const g = loadGraph();
    console.log(
      put(text) +
        (en
          ? `\n## This screen\n\nProject: ${g.project?.name ?? '—'}. Address: ${URL_BASE}. Command: \`${cmd}\`.\n\nThe Ekran program lives in \`${ROOT}\`: the reference is \`docs/en/\`, the code is \`src/\`, \`server/\`, \`screen/tools/\`. Check things there; the project folder does not have it. "Help the developer": ${helpDevOn() ? 'on' : 'off — the log is not written'}.\n\nBubble topics (\`--category\`): ${g.categories.map((c) => `\`${c.id}\` ${c.title}`).join(', ')}.\n`
          : `\n## Этот экран\n\nПроект: ${g.project?.name ?? '—'}. Адрес: ${URL_BASE}. Команда: \`${cmd}\`.\n\nПрограмма Экрана лежит в \`${ROOT}\`: справка — \`docs/\`, код — \`src/\`, \`server/\`, \`screen/tools/\`. Сверяться — здесь, в папке проекта её нет. «Помогать разработчику»: ${helpDevOn() ? 'включено' : 'выключено — журнал не пишется'}.\n\nТемы пузырей (\`--category\`): ${g.categories.map((c) => `\`${c.id}\` ${c.title}`).join(', ')}.\n`),
    );
  },
};
