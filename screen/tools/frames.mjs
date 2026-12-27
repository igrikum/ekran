/** Частота кадров ролика и снимок кадра по имени (frame-names, 24.12.2026). Общие для экрана (сервер) и команды screen frame. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { frameTime } from './frame-names.mjs';

const which = (/** @type {string} */ name) => [...(process.env.PATH ?? '').split(path.delimiter), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin'].map((d) => path.join(d, process.platform === 'win32' ? `${name}.exe` : name)).find((f) => fs.existsSync(f)) ?? null;

/** Коробка с данными о ролике (moov) из файла mp4 или mov: сами кадры не читаем, файл может быть на гигабайты. @param {string} file */
function moovOf(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const head = Buffer.alloc(16);
    for (let at = 0; at + 8 <= size; ) {
      if (fs.readSync(fd, head, 0, 16, at) < 8) return null;
      let len = head.readUInt32BE(0);
      const type = head.toString('latin1', 4, 8);
      let skip = 8;
      if (len === 1) {
        len = Number(head.readBigUInt64BE(8));
        skip = 16;
      } else if (len === 0) len = size - at;
      if (len < skip) return null;
      if (type === 'moov') {
        if (len > 256e6) return null;
        const b = Buffer.alloc(len - skip);
        fs.readSync(fd, b, 0, b.length, at + skip);
        return b;
      }
      at += len;
    }
    return null;
  } finally {
    fs.closeSync(fd);
  }
}
/** @param {Buffer} b @param {string} type @returns {Buffer[]} */
function boxes(b, type) {
  const out = [];
  for (let at = 0; at + 8 <= b.length; ) {
    const len = b.readUInt32BE(at);
    if (len < 8 || at + len > b.length) break;
    if (b.toString('latin1', at + 4, at + 8) === type) out.push(b.subarray(at + 8, at + len));
    at += len;
  }
  return out;
}
/** @param {string} file @returns {{ fps: number, frames: number } | null} */
function fromMp4(file) {
  const moov = moovOf(file);
  if (!moov) return null;
  for (const trak of boxes(moov, 'trak')) {
    const mdia = boxes(trak, 'mdia')[0];
    const hdlr = mdia && boxes(mdia, 'hdlr')[0];
    const mdhd = mdia && boxes(mdia, 'mdhd')[0];
    if (!mdia || !hdlr || !mdhd || hdlr.toString('latin1', 8, 12) !== 'vide') continue;
    const scale = mdhd.readUInt32BE(mdhd[0] === 1 ? 20 : 12);
    const minf = boxes(mdia, 'minf')[0];
    const stbl = minf && boxes(minf, 'stbl')[0];
    const stts = stbl && boxes(stbl, 'stts')[0];
    if (!scale || !stts) return null;
    /** @type {Map<number, number>} */
    const by = new Map();
    let frames = 0;
    let ticks = 0;
    for (let i = 0, n = stts.readUInt32BE(4); i < n && 16 + i * 8 <= stts.length; i++) {
      const count = stts.readUInt32BE(8 + i * 8);
      const delta = stts.readUInt32BE(12 + i * 8);
      frames += count;
      ticks += count * delta;
      if (delta) by.set(delta, (by.get(delta) ?? 0) + count);
    }
    const top = [...by].sort((a, c) => c[1] - a[1])[0];
    if (!frames || !top) return null;
    // кадры почти одной длины (29,97 записывают то 1001, то 1002) — средняя; длина гуляет (запись экрана, телефон) — самая частая
    const even = [...by].filter(([d]) => Math.abs(d - top[0]) <= Math.max(1, top[0] * 0.02)).reduce((s, [, c]) => s + c, 0) >= frames - 2;
    const mid = [...by].filter(([d]) => Math.abs(d - top[0]) <= Math.max(1, top[0] * 0.02));
    const step = even ? mid.reduce((s, [d, c]) => s + d * c, 0) / mid.reduce((s, [, c]) => s + c, 0) : top[0];
    const fps = scale / step;
    return { fps, frames: even ? frames : Math.max(1, Math.round((ticks / scale) * fps)) };
  }
  return null;
}
/** @param {string} file @returns {{ fps: number, frames: number } | null} */
function fromProbe(file) {
  const bin = which('ffprobe');
  if (!bin) return null;
  const r = spawnSync(bin, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=avg_frame_rate,r_frame_rate:format=duration', '-of', 'json', file], { encoding: 'utf8', timeout: 8000 });
  try {
    const j = JSON.parse(r.stdout);
    const rate = (/** @type {string} */ s) => Number(s?.split('/')[0]) / Number(s?.split('/')[1] || 1);
    const fps = [rate(j.streams[0].avg_frame_rate), rate(j.streams[0].r_frame_rate)].find((v) => v > 0 && v <= 480);
    const dur = Number(j.format?.duration);
    return fps ? { fps, frames: dur > 0 ? Math.max(1, Math.round(dur * fps)) : 0 } : null;
  } catch {
    return null;
  }
}
/** @type {Map<string, { fps: number, frames: number } | null>} */
const known = new Map();
/** Сколько кадров в секунде и во всём ролике. Не узналось — null: номер тогда не показываем, чтобы не соврать. @param {string} file */
export function frameRate(file) {
  try {
    const st = fs.statSync(file);
    const key = `${file}|${st.size}|${st.mtimeMs}`;
    if (known.has(key)) return known.get(key) ?? null;
    let r = null;
    try {
      r = /\.(mp4|mov|m4v)$/i.test(file) ? fromMp4(file) : null;
    } catch {
      r = null; // файл с необычным устройством — спросим ffprobe
    }
    r ??= fromProbe(file);
    if (r && !(r.fps > 0 && r.fps <= 480)) r = null;
    known.set(key, r);
    return r;
  } catch {
    return null;
  }
}
/** Снимок кадра в png. Берём последний кадр не позже нужной секунды — ровно то, что видно в плеере. @param {string} file @param {number} n @param {number} fps @returns {string | null} путь к снимку */
export function frameShot(file, n, fps) {
  const bin = which('ffmpeg');
  if (!bin) return null;
  const dir = path.join(os.tmpdir(), 'ekran-frames');
  fs.mkdirSync(dir, { recursive: true });
  const out = path.join(dir, `${path.basename(file).replace(/\.[^.]+$/, '')}-${n}.png`);
  fs.rmSync(out, { force: true });
  const end = frameTime(n, fps);
  for (const back of [0.3, 3, end]) {
    const from = Math.max(0, end - back);
    spawnSync(bin, ['-v', 'error', '-y', '-ss', from.toFixed(6), '-i', file, '-t', (end - from).toFixed(6), '-an', '-update', '1', out], { timeout: 60000 });
    if (fs.existsSync(out)) return out;
    if (!from) break;
  }
  return null;
}
