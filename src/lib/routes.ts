const normalizedBase = import.meta.env.BASE_URL.endsWith('/')
  ? import.meta.env.BASE_URL
  : `${import.meta.env.BASE_URL}/`;

export const routes = {
  home: normalizedBase,
  about: `${normalizedBase}about/`,
} as const;
