// 浏览器与 Node 共用的子路径结果链接校验（含稳定锚点）。
export async function checkLink(url, origin = '') {
  const [path, fragment] = String(url).split('#');
  const target = origin ? new URL(path, origin).href : path;
  try {
    const response = await fetch(target);
    if (!response.ok) return { url, ok: false, reason: `HTTP ${response.status}` };
    if (fragment) {
      const html = await response.text();
      if (!html.includes(`id="${fragment}"`)) {
        return { url, ok: false, reason: `missing #${fragment}` };
      }
    }
    return { url, ok: true, reason: '' };
  } catch (error) {
    return { url, ok: false, reason: String(error) };
  }
}
