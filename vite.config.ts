import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { screenData } from './server/screen-plugin';

/** Второй экран (другой проект): SCREEN_PORT и SCREEN_DATA. У него свой порт, свои данные и свой кэш сборки — с основным не пересекается. */
const port = Number(process.env.SCREEN_PORT) || 5199;

export default defineConfig({
  plugins: [react(), screenData()],
  cacheDir: port === 5199 ? 'node_modules/.vite' : `node_modules/.vite-${port}`,
  // cors: false — экран не разрешает другим сайтам читать свои ответы; fs.deny — файлы данных не отдаются как обычные файлы проекта
  server: { port, strictPort: true, host: '127.0.0.1', cors: false, fs: { deny: ['**/screen/data/**', '**/screen/workspaces/**', '**/screen/.backups/**', '**/screen/.locks/**', '.env', '.env.*', '*.{crt,pem}'] }, watch: { ignored: ['**/screen/data/**', '**/screen/workspaces/**', '**/screen/.backups/**', '**/screen/.locks/**', '**/docs/**', '**/dist/**', '**/dist.tmp-*/**', '**/dist.old-*/**'] } },
  preview: { port, strictPort: true, host: '127.0.0.1' },
});
