/* Картинки и видео из media в живой сценке (пузырь play-media, 13.12.2026).
   Сценка живёт в песочнице без своего адреса: её запрос к Экрану браузер глушит сам (в панели Claude он до сервера не доходит),
   а сервер такой запрос (Origin: null) отклоняет — это защита от посторонних сайтов, её не ослабляем.
   Поэтому файл берёт сам Экран: сценка просит путь, Экран читает /media/<путь> обычным GET и отдаёт ей содержимое,
   из которого сценка делает свой адрес blob:. Только файлы media, только чтение, только картинки, видео и звук. */

/** Путь к файлу media, как его пишут в сценке: /media/x.png, media/x.png или полный адрес Экрана на этом компьютере. */
export const PLAY_MEDIA_RE = /^(?:https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?)?\/?media\/(.+)$/i;

/** Чистый путь внутри media или null: без «..», пустых частей, обратной косой, нулевого знака, ? и #. */
export function playMediaPath(raw: unknown): string | null {
  const s = String(raw ?? '').trim();
  const m = PLAY_MEDIA_RE.exec(s);
  let p = m ? m[1] : s.replace(/^\/+/, '');
  try {
    p = decodeURIComponent(p);
  } catch {
    /* «%» без кода — имя как есть */
  }
  if (!p || p.length > 500 || /[\0\\?#]/.test(p) || /^[a-z]+:/i.test(p)) return null;
  const parts = p.split('/');
  if (parts.some((x) => !x || x === '.' || x === '..')) return null;
  return parts.join('/');
}

/** Что сценке можно отдать: картинки, видео, звук. Остальное в media (страницы, json, pdf, тексты) — нет. */
export const PLAY_MEDIA_KINDS = /^(image|video|audio)\//i;

/** Прочитать файл для сценки: Blob — получилось, строка — почему нет. fetch подменяется в самопроверке. */
export async function readPlayMedia(raw: unknown, get: typeof fetch = fetch): Promise<Blob | string> {
  const p = playMediaPath(raw);
  if (!p) return 'путь не из media';
  let r: Response;
  try {
    r = await get(`/media/${p.split('/').map(encodeURIComponent).join('/')}`, { method: 'GET', credentials: 'same-origin', redirect: 'error', cache: 'no-cache' });
  } catch {
    return 'файл не прочитался';
  }
  if (!r.ok) return 'файла нет';
  if (!PLAY_MEDIA_KINDS.test(r.headers.get('content-type') ?? '')) return 'не картинка, не видео и не звук';
  return await r.blob();
}

/** Сколько разных файлов одна сценка может попросить: хватает на мудборд, не хватает на перебор папки. */
export const PLAY_MEDIA_MAX = 200;

/**
 * src="/media/…" и poster="/media/…" в тегах сценки → data-ek-src / data-ek-poster: браузер не пытается грузить их сам
 * (запрос всё равно бы не прошёл), а мост сценки сразу просит файл у Экрана. Меняются только атрибуты внутри тегов,
 * код скриптов (`const src = "/media/…"`) не трогается.
 */
export function holdPlayMedia(html: string): string {
  return html.replace(/<[a-zA-Z][^<>]*>/g, (tag) =>
    tag.replace(/(\s)(src|poster)(\s*=\s*)(["'])([^"']*)\4/gi, (all, sp, name, eq, q, val) =>
      PLAY_MEDIA_RE.test(val.trim()) ? `${sp}data-ek-${name.toLowerCase()}${eq}${q}${val}${q}` : all,
    ),
  );
}

/**
 * Мост внутри сценки: находит картинки, видео, звук и <image> в svg с путём из media (написанные сразу или добавленные
 * скриптом позже), просит файл у Экрана и ставит свой адрес blob:. Для фона в CSS и canvas — `await ekran.media("x.png")`.
 * Не дошёл файл — у элемента появляется data-ek-missing.
 */
export const PLAY_MEDIA_BRIDGE = `<script>(()=>{const P=${PLAY_MEDIA_RE.toString()};const SVG='http://www.w3.org/2000/svg',XL='http://www.w3.org/1999/xlink';const got=new Map(),wait=new Map();let n=0;
const media=(src)=>{const s=String(src);const m=P.exec(s);const p=m?m[1]:s.replace(/^\\/+/,'');if(!got.has(p))got.set(p,new Promise((ok,no)=>{const id=++n;wait.set(id,{ok,no});parent.postMessage({ekranPlay:1,type:'media',id,path:p},'*')}));return got.get(p)};
addEventListener('message',(e)=>{const m=e.data;if(e.source!==parent||!m||m.ekranPlay!==1||m.type!=='media')return;const w=wait.get(m.id);if(!w)return;wait.delete(m.id);m.blob instanceof Blob?w.ok(URL.createObjectURL(m.blob)):w.no(new Error(m.error||'нет файла'))});
window.ekran=Object.assign(window.ekran||{},{media});
const put=(el,a,v)=>media(v).then((u)=>{el.setAttribute(a,u);el.removeAttribute('data-ek-missing');const p=el.parentElement;if(el.localName==='source'&&p&&p.load)p.load()},()=>el.setAttribute('data-ek-missing',v));
const one=(el)=>{if(!el||el.nodeType!==1)return;for(const a of ['src','poster']){let v=el.getAttribute('data-ek-'+a);if(v)el.removeAttribute('data-ek-'+a);else{const s=el.getAttribute(a);if(s&&P.test(s.trim())){v=s;el.removeAttribute(a)}}if(v)put(el,a,v.trim())}
if(el.localName==='image'&&el.namespaceURI===SVG){const h=el.getAttribute('href')||el.getAttributeNS(XL,'href');if(h&&P.test(h.trim())){el.removeAttributeNS(XL,'href');el.removeAttribute('href');put(el,'href',h.trim())}}};
const all=(r)=>{one(r);if(r.querySelectorAll)r.querySelectorAll('[src],[poster],[data-ek-src],[data-ek-poster],image').forEach(one)};
new MutationObserver((ms)=>{for(const m of ms){if(m.type==='attributes')one(m.target);else m.addedNodes.forEach((x)=>x.nodeType===1&&all(x))}}).observe(document.documentElement,{subtree:true,childList:true,attributes:true,attributeFilter:['src','poster','href','data-ek-src','data-ek-poster']});
})();<\/script>`;
