// 一次性原型专用 Astro 配置：复用生产配置注入构建期语料端点，输出只写入 .cache/。
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { defineConfig } from 'astro/config';

import productionConfig from '../../../astro.config.mjs';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const prototypeDir = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  ...productionConfig,
  root: ROOT,
  outDir: join(prototypeDir, '.cache', 'corpus-site'),
  integrations: [
    ...(productionConfig.integrations ?? []),
    {
      name: 'search-proof-corpus-endpoint',
      hooks: {
        'astro:config:setup': ({ injectRoute }) => {
          injectRoute({
            pattern: '/__search-proof-corpus',
            entrypoint: join(prototypeDir, 'corpus-endpoint.astro'),
          });
        },
      },
    },
  ],
});
