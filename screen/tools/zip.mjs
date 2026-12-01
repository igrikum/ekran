/**
 * Упаковать и распаковать .zip на любой системе (письмо друга с Windows, 01.12.2026: «zip ENOENT»).
 * На Маке и Linux — привычные zip и unzip. На Windows их нет, зато есть свой tar.exe (Windows 10 и новее),
 * он умеет zip; если и его нет — PowerShell. Берём именно системный tar.exe: tar из Git Bash zip не делает.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const WIN = process.platform === 'win32';
const winTar = () => {
  const p = path.join(process.env.SystemRoot || process.env.windir || 'C:\\Windows', 'System32', 'tar.exe');
  return fs.existsSync(p) ? p : null;
};
const ps = (cmd) => execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', cmd], { stdio: 'ignore' });
const q = (s) => `'${String(s).replace(/'/g, "''")}'`;

/** Упаковать папку `name` из `cwd` в архив `out` (путь целиком). */
export function packZip(out, name, cwd) {
  if (!WIN) return execFileSync('zip', ['-r', '-X', '-q', out, name], { cwd });
  const tar = winTar();
  if (tar) return execFileSync(tar, ['-a', '-c', '-f', out, name], { cwd, stdio: 'ignore' });
  return ps(`Compress-Archive -Path ${q(path.join(cwd, name))} -DestinationPath ${q(out)} -Force`);
}

/** Распаковать архив `zip` в папку `dir` (поверх того, что там есть). */
export function unpackZip(zip, dir) {
  if (!WIN) return execFileSync('unzip', ['-q', '-o', zip, '-d', dir], { stdio: 'ignore' });
  fs.mkdirSync(dir, { recursive: true });
  const tar = winTar();
  if (tar) return execFileSync(tar, ['-x', '-f', zip, '-C', dir], { stdio: 'ignore' });
  return ps(`Expand-Archive -Path ${q(zip)} -DestinationPath ${q(dir)} -Force`);
}

/** Список файлов в архиве (пути через «/»). */
export function listZip(zip) {
  if (!WIN) return execFileSync('unzip', ['-Z1', zip], { encoding: 'utf8' }).split('\n').filter(Boolean);
  const tar = winTar();
  if (tar) return execFileSync(tar, ['-t', '-f', zip], { encoding: 'utf8' }).split(/\r?\n/).filter(Boolean).map((f) => f.replace(/\\/g, '/'));
  const out = execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', `Add-Type -A System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::OpenRead(${q(zip)}).Entries | % FullName`], { encoding: 'utf8' });
  return out.split(/\r?\n/).filter(Boolean).map((f) => f.replace(/\\/g, '/'));
}
