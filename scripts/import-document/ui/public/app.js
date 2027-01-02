const byId = (id) => document.getElementById(id);
const pickers = document.querySelectorAll('[data-picker]');
const fidelityLabels = { preserved: '完整保留', degraded: '带警告降级', unsupported: '明确不支持' };
const diagnosticLabels = {
  ID_INVALID: '知识点 ID 应以 point: 开头，后接用连字符分隔的小写字母或数字。',
  SLUG_INVALID: '规范地址可用小写字母、数字和连字符，例如 mysql-index。',
};
const decisions = new Map();
const options = new Map();
const modified = new Set();
let files = [];
let batch;
let selected = 0;
let busy = false;
let stale = false;

function element(tag, text) {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

async function request(path, init) {
  const response = await fetch('/api/' + path, init);
  const data = await response.json();
  if (!response.ok) throw new Error([data.error, data.recovery].filter(Boolean).join(' '));
  return data;
}

function showError(error) {
  const region = byId('error');
  region.textContent = error instanceof TypeError ? '无法连接本机服务，请检查终端和文件后重新预览。' : error.message;
  region.hidden = false;
  region.focus();
}

function setBusy(message) {
  busy = Boolean(message);
  byId('status').textContent = message;
  for (const button of pickers) button.disabled = busy;
  byId('batch').inert = busy;
  byId('refresh').disabled = busy;
  if (busy) byId('error').hidden = true;
  if (batch) updateActions();
}

function fileStatus(entry) {
  if (modified.has(entry.path)) return '待更新';
  if (decisions.get(entry.index) === 'skipped') return '已跳过';
  if (decisions.get(entry.index) === 'confirmed') return '已确认';
  if (entry.state === 'blocked') return '已阻断';
  return entry.plan.status === 'warning' ? '有警告' : '待确认';
}

function updateActions() {
  const { entries } = batch;
  const current = entries[selected];
  const choice = decisions.get(selected);
  const confirmed = entries.filter(({ index }) => decisions.get(index) === 'confirmed').length;
  const pending = entries.length - decisions.size;
  for (const entry of entries) {
    const button = byId('file-list').children[entry.index];
    button.setAttribute('aria-current', String(entry.index === selected));
    button.lastElementChild.textContent = fileStatus(entry);
    button.dataset.state = decisions.get(entry.index) || entry.plan.status;
  }
  byId('confirm').setAttribute('aria-pressed', String(choice === 'confirmed'));
  byId('skip').setAttribute('aria-pressed', String(choice === 'skipped'));
  const outdated = busy || stale || modified.has(current.path);
  byId('confirm').disabled = outdated || current.state === 'blocked';
  byId('skip').disabled = outdated;
  byId('apply').disabled = busy || stale || modified.size > 0 || pending > 0 || !confirmed;
  byId('pending').hidden = !modified.has(current.path);
  const counts = '已确认 ' + confirmed + ' · 已跳过 ' + (decisions.size - confirmed) + ' · 待处理 ' + pending;
  byId('summary').textContent = modified.size || stale ? '请重新预览，再确认更新后的计划。' : counts;
}

function choose(state) {
  if (decisions.get(selected) === state) decisions.delete(selected);
  else decisions.set(selected, state);
  updateActions();
}

function diagnosticLocation(diagnostic) {
  const places = [];
  if (diagnostic.page) places.push('第 ' + diagnostic.page + ' 页');
  if (diagnostic.paragraph) places.push('第 ' + diagnostic.paragraph + ' 段');
  if (diagnostic.table) places.push('第 ' + diagnostic.table + ' 个表格');
  if (diagnostic.line) places.push('第 ' + diagnostic.line + ' 行');
  return places.join(' · ') || diagnostic.source;
}

function showDiagnostics(plan) {
  const list = byId('diagnostics');
  list.replaceChildren();
  if (!plan.diagnostics.length) list.textContent = '未发现问题';
  const hasTargetConflict = plan.diagnostics.some(({ code }) => code === 'TARGET_CONFLICT');
  for (const diagnostic of plan.diagnostics) {
    // The actionable target conflict already lists these duplicate fields and paths.
    if (hasTargetConflict && diagnostic.source === plan.target &&
        ['ID_DUPLICATE', 'SLUG_DUPLICATE'].includes(diagnostic.code)) continue;
    const item = document.createElement('div');
    const severity = diagnostic.severity === 'error' ? '阻断' : '警告';
    item.dataset.state = diagnostic.severity;
    const label = diagnostic.source === plan.target ? diagnosticLabels[diagnostic.code] : undefined;
    item.append(element('strong', severity + ' · ' + diagnosticLocation(diagnostic)),
      element('p', label ?? diagnostic.message));
    list.append(item);
  }
}

function showAttachments(plan, settings) {
  const list = byId('attachments');
  list.replaceChildren();
  if (!plan.attachments.length) list.textContent = '无可审批附件';
  for (const asset of plan.attachments) {
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.value = asset.id;
    checkbox.checked = settings.publishAttachments?.includes(asset.id) ?? asset.approved;
    const label = document.createElement('label');
    label.className = 'check';
    const name = element('span', '公开 ' + asset.filename);
    const description = document.createElement('small');
    function updateVisibility() {
      const visibility = checkbox.checked ? '本计划已批准公开' : '本计划未批准公开';
      const status = checkbox.checked === asset.approved ? visibility : '待重新预览';
      description.textContent = status + ' · ' + asset.size.toLocaleString() + ' 字节';
    }
    checkbox.addEventListener('input', updateVisibility);
    updateVisibility();
    name.append(description);
    if (asset.approved) name.append(element('small', asset.path));
    const shared = batch.entries.filter((entry) => entry.index !== selected &&
      entry.state === 'confirmable' && decisions.get(entry.index) !== 'skipped' &&
      entry.plan.attachments.some((other) => other.id === asset.id && other.approved));
    if (shared.length) {
      const sources = shared.map((entry) => entry.path).join('、');
      name.append(element('small', '同一附件在 ' + sources + ' 中获批。导入相应计划将公开此附件。'));
    }
    label.append(checkbox, name);
    list.append(label);
  }
}

function showPlan(index) {
  selected = index;
  const { path, plan, html } = batch.entries[index];
  const settings = options.get(path) ?? {};
  byId('source').textContent = plan.encoding === 'unknown' ? path : path + ' · ' + plan.encoding;
  byId('fidelity').textContent = fidelityLabels[plan.fidelity];
  byId('fidelity').dataset.state = plan.fidelity;
  // Only the local server's restricted Markdown renderer produces this HTML.
  byId('preview').innerHTML = html;
  if (!plan.markdown) byId('preview').textContent = '暂无可预览的正文，请查看转换诊断。';
  byId('source-view').open = false;
  byId('source-view').hidden = !plan.markdown;
  byId('markdown').textContent = plan.markdown;
  byId('point-title').textContent = plan.draft.title;
  byId('metadata').textContent = plan.draft.difficulty + ' · ' + plan.draft.summary;
  const conflict = plan.conflicts.length && plan.status === 'blocked';
  byId('target').textContent = (plan.overwrite ? '覆盖 · ' : '') + plan.target;
  byId('target').hidden = conflict && plan.conflicts.includes(plan.target);
  byId('conflicts').textContent = conflict ? '目标冲突 · ' + plan.conflicts.join('、') : '';
  byId('point-id').value = settings.id ?? plan.draft.id;
  byId('slug').value = settings.slug ?? plan.draft.slug;
  byId('overwrite').checked = settings.overwrite ?? plan.overwrite;
  byId('target-settings').open = plan.overwrite || modified.has(path) || plan.conflicts.includes(plan.target) ||
    plan.diagnostics.some(({ code }) => ['ID_INVALID', 'SLUG_INVALID', 'SCHEMA_INVALID', 'OVERWRITE_INVALID'].includes(code));
  showAttachments(plan, settings);
  showDiagnostics(plan);
  updateActions();
}

function editPlan(event) {
  const { path } = batch.entries[selected];
  if (event.target === byId('point-id') || event.target === byId('slug')) byId('overwrite').checked = false;
  const approved = document.querySelectorAll('#attachments input:checked');
  options.set(path, {
    id: byId('point-id').value,
    slug: byId('slug').value,
    overwrite: byId('overwrite').checked,
    publishAttachments: Array.from(approved, (input) => input.value),
  });
  modified.add(path);
  decisions.delete(selected);
  updateActions();
}

function displayBatch(next) {
  const list = byId('file-list');
  list.replaceChildren();
  for (const entry of next.entries) {
    const previous = batch?.entries[entry.index];
    if (previous?.path !== entry.path || previous.plan.integrity !== entry.plan.integrity) decisions.delete(entry.index);
    const button = document.createElement('button');
    const name = entry.path.includes('/') ? entry.path.slice(entry.path.indexOf('/') + 1) : entry.source;
    button.append(element('strong', name), element('span', ''));
    button.addEventListener('click', () => showPlan(entry.index));
    list.append(button);
  }
  batch = next;
  stale = false;
  modified.clear();
  byId('count').textContent = batch.entries.length + ' 份';
  byId('picker').classList.add('compact');
  byId('title').textContent = '导入审阅';
  byId('batch').hidden = false;
  showPlan(selected);
}

function invalidateBatch(error) {
  stale = true;
  decisions.clear();
  showError(error);
}

async function preview() {
  const refreshing = Boolean(batch);
  setBusy('正在生成导入计划…');
  try {
    const form = new FormData();
    form.append('options', JSON.stringify(Object.fromEntries(options)));
    for (const file of files) form.append('file:' + (file.webkitRelativePath || file.name), file, file.name);
    displayBatch(await request('preview', { method: 'POST', body: form }));
  } catch (error) {
    invalidateBatch(error);
  } finally {
    setBusy('');
  }
  if (!stale) {
    if (refreshing) byId('refresh').focus();
    else byId('file-list').firstElementChild.focus();
  }
}

function showResult(result) {
  const region = byId('result');
  region.replaceChildren(element('h2', '导入完成'));
  for (const entry of result.entries) {
    const status = entry.state === 'applied' ? '已导入' : '已跳过';
    region.append(element('strong', status + ' · ' + entry.source));
    for (const path of entry.written) region.append(element('p', path));
  }
  for (const warning of result.warnings ?? []) region.append(element('p', warning));
  byId('batch').hidden = true;
  region.hidden = false;
  region.focus();
}

async function apply() {
  setBusy('正在应用批次…');
  try {
    const choices = batch.entries.map(({ index, plan }) => decisions.get(index) === 'confirmed'
      ? { index, state: 'confirmed', integrity: plan.integrity }
      : { index, state: 'skipped' });
    const result = await request('apply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ integrity: batch.integrity, decisions: choices }),
    });
    showResult(result);
    files = [];
    batch = undefined;
  } catch (error) {
    invalidateBatch(error);
  } finally {
    setBusy('');
  }
}

for (const button of pickers) {
  const input = byId(button.dataset.picker);
  button.addEventListener('click', () => input.click());
  input.addEventListener('change', () => {
    if (!input.files.length || busy) return;
    files = Array.from(input.files);
    input.value = '';
    selected = 0;
    batch = undefined;
    options.clear();
    decisions.clear();
    modified.clear();
    byId('batch').hidden = true;
    byId('result').hidden = true;
    preview();
  });
}

byId('details').addEventListener('input', editPlan);
byId('refresh').addEventListener('click', preview);
byId('confirm').addEventListener('click', () => choose('confirmed'));
byId('skip').addEventListener('click', () => choose('skipped'));
byId('apply').addEventListener('click', apply);

const dialog = document.querySelector('dialog');
byId('close').addEventListener('click', () => dialog.close());
byId('limits').addEventListener('click', async () => {
  try {
    const limits = await request('limits');
    const size = (bytes) => bytes / 1024 / 1024 + ' MiB';
    byId('limit-values').replaceChildren(
      element('dt', '单份原件或附件'), element('dd', size(limits.maxFileBytes)),
      element('dt', '单批原始文档'), element('dd', limits.maxBatchFiles + ' 份'),
      element('dt', 'DOCX 解压后总量'), element('dd', size(limits.maxDocxExpandedBytes)),
      element('dt', '仓库附件与留存原件'), element('dd', size(limits.maxAttachmentTotalBytes)),
      element('dt', '单次本机请求（含表单）'), element('dd', size(limits.maxUploadBytes)),
    );
    dialog.showModal();
  } catch (error) {
    showError(error);
  }
});
