import { defineConfig } from 'astro/config';
import tailwindcss from '@tailwindcss/vite';
import { BASE_PATH, SITE_ORIGIN } from './site.config.mjs';

export default defineConfig({
  site: SITE_ORIGIN,
  base: BASE_PATH,
  trailingSlash: 'always',
  vite: {
    plugins: [tailwindcss()],
  },
});
