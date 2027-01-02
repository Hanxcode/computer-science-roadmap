const STATUS_LABELS = { ready: '就绪', warning: '有警告', blocked: '已阻断' };
const STATE_LABELS = { confirmable: '可确认', blocked: '已阻断' };
const FIDELITY_LABELS = { preserved: '完整保留', degraded: '带警告降级', unsupported: '明确不支持' };
const SEVERITY_LABELS = { warning: '警告', error: '阻断' };

const els = {
  fileInput: document.querySelector('#file-input'),
  uploadStatus: document.querySelector('#upload-status'),
  batchSummary: document.querySelector('#batch-summary'),
  actionStatus: document.querySelector('#action-status'),
  fileList: document.querySelector('#file-list'),
  applyBatch: document.querySelector('#apply-batch'),
  batchHint: document.querySelector('#batch-hint'),
  applyResult: document.querySelector('#apply-result'),
};

const state = {
  batch: null,
  updated: new Map(),
  decisions: new Map(),
  results: new Map(),
  stale: false,
  appliedBatch: false,
  busy: false,
};

function create(tag, options = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(options)) {
    if (value === undefined || value === null) continue;
    if (key === 'dataset') Object.assign(node.dataset, value);
    else if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'attrs') {
      for (const [name, attrValue] of Object.entries(value)) node.setAttribute(name, attrValue);
    } else if (key.startsWith('on') && typeof value === 'function') {
      node.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (key in node && typeof value !== 'string') {
      node[key] = value;
    } else {
      node.setAttribute(key, value);
    }
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child.nodeType ? child : document.createTextNode(String(child)));
  }
  return node;
}

function planFor(index) {
  return state.updated.get(index) ?? state.batch.entries[index].plan;
}

function entryStateFor(entry, plan) {
  if (state.updated.has(entry.index)) return plan.status === 'blocked' ? 'blocked' : 'confirmable';
  return entry.state;
}

function locationText(diagnostic) {
  const parts = [];
  if (diagnostic.source) parts.push(diagnostic.source);
  if (diagnostic.line) parts.push(`第 ${diagnostic.line} 行`);
  if (diagnostic.page) parts.push(`第 ${diagnostic.page} 页`);
  if (diagnostic.paragraph) parts.push(`第 ${diagnostic.paragraph} 段`);
  if (diagnostic.table) parts.push(`第 ${diagnostic.table} 个表格`);
  return parts.join(' · ');
}

function attachmentLabel(attachment) {
  return `${attachment.filename} · ${attachment.size} 字节 · ${attachment.approved ? '已批准公开' : '仅本机，未公开'}`;
}

function buildCard(index) {
  const entry = state.batch.entries[index];
  const plan = planFor(index);
  const currentState = entryStateFor(entry, plan);
  const result = state.results.get(index);
  const locked = state.appliedBatch || Boolean(result);

  const header = create('header', { class: 'card-header' },
    create('h3', { id: `file-title-${index}`, text: entry.source }),
    create('div', { class: 'badges' },
      create('span', {
        class: `badge state-${currentState}`,
        dataset: { role: 'state' },
        text: STATE_LABELS[currentState],
      }),
      create('span', {
        class: `badge status-${plan.status}`,
        dataset: { role: 'plan-status' },
        text: STATUS_LABELS[plan.status],
      }),
      create('span', {
        class: `badge fidelity-${plan.fidelity}`,
        dataset: { role: 'fidelity' },
        text: FIDELITY_LABELS[plan.fidelity],
      }),
    ),
  );

  const metadata = create('dl', { class: 'metadata' },
    create('div', {}, create('dt', { text: '格式 / 编码' }), create('dd', { text: `${plan.format} / ${plan.encoding}` })),
    create('div', {}, create('dt', { text: '知识点 ID' }), create('dd', { text: plan.draft.id })),
    create('div', {}, create('dt', { text: '规范地址' }), create('dd', { text: plan.draft.slug })),
    create('div', {}, create('dt', { text: '目标路径' }), create('dd', { text: plan.target })),
    create('div', {}, create('dt', { text: '原始文件' }),
      create('dd', { text: plan.original.visibility === 'local' ? '仅本机留存（未批准公开）' : `${plan.original.visibility}：${plan.original.path}` })),
  );

  const conflicts = plan.conflicts.length
    ? create('p', { class: 'conflict-target', dataset: { conflicts: plan.conflicts.join('|') } },
        `冲突目标：${plan.conflicts.join('、')}`)
    : null;

  const selectedDecision = state.decisions.get(index);
  const decisionFieldset = create('fieldset', { class: 'decision', disabled: locked },
    create('legend', { text: `处理决定：${entry.source}` }),
    create('label', { class: 'inline-choice' },
      create('input', {
        type: 'radio',
        id: `decision-${index}-confirmed`,
        name: `decision-${index}`,
        value: 'confirmed',
        checked: selectedDecision === 'confirmed',
        disabled: locked || currentState === 'blocked',
        onchange: () => setDecision(index, 'confirmed'),
      }),
      `确认 ${entry.source}`,
    ),
    create('label', { class: 'inline-choice' },
      create('input', {
        type: 'radio',
        id: `decision-${index}-skipped`,
        name: `decision-${index}`,
        value: 'skipped',
        checked: selectedDecision === 'skipped',
        disabled: locked,
        onchange: () => setDecision(index, 'skipped'),
      }),
      `跳过 ${entry.source}`,
    ),
    currentState === 'blocked'
      ? create('p', { class: 'help', text: '已阻断文件不能确认，只能修正后重新预览或在批次中明确跳过。' })
      : null,
  );

  const attachmentItems = plan.attachments.length
    ? plan.attachments.map((attachment, attachmentIndex) => {
        const id = `attachment-${index}-${attachmentIndex}`;
        return create('label', { class: 'attachment-choice', for: id },
          create('input', {
            type: 'checkbox',
            id,
            checked: Boolean(attachment.approved),
            disabled: locked,
            dataset: { attachmentId: attachment.id },
            onchange: () => {
              els.actionStatus.textContent = `已更改 ${entry.source} 的附件公开选择，请点击“重新预览此文件”应用。`;
            },
          }),
          create('span', { class: 'attachment-text', text: attachmentLabel(attachment) }),
          create('span', { class: 'attachment-path', text: attachment.path }),
        );
      })
    : [create('p', { class: 'help', text: '无附件。' })];
  const attachmentFieldset = create('fieldset', { class: 'attachments', disabled: locked },
    create('legend', { text: '附件审批（默认仅本机，逐项勾选后重新预览）' }),
    ...attachmentItems,
  );

  const repreviewDetails = create('details', { class: 'repreview', id: `details-${index}` },
    create('summary', { id: `summary-${index}`, text: '逐项重新预览（单文件共享核心）' }),
    create('div', { class: 'repreview-fields' },
      create('label', { for: `id-${index}` }, '知识点 ID（可选，冲突时用于新 ID）'),
      create('input', { type: 'text', id: `id-${index}`, placeholder: plan.draft.id, disabled: locked }),
      create('label', { for: `slug-${index}` }, '规范地址（可选）'),
      create('input', { type: 'text', id: `slug-${index}`, placeholder: plan.draft.slug, disabled: locked }),
      create('label', { class: 'inline-choice' },
        create('input', { type: 'checkbox', id: `overwrite-${index}`, disabled: locked }),
        '明确覆盖已有知识点',
      ),
      create('button', {
        type: 'button',
        id: `repreview-${index}`,
        disabled: locked,
        onclick: () => repreview(index),
        text: '重新预览此文件',
      }),
    ),
  );

  const diagnosticItems = plan.diagnostics.length
    ? plan.diagnostics.map((diagnostic) => create('li', {
        class: `diagnostic severity-${diagnostic.severity}`,
        dataset: { code: diagnostic.code, severity: diagnostic.severity },
      },
      create('span', { class: 'diag-code', text: diagnostic.code }),
      create('span', { class: `diag-severity ${diagnostic.severity}`, text: SEVERITY_LABELS[diagnostic.severity] }),
      create('span', { class: 'diag-message', text: diagnostic.message }),
      create('span', { class: 'diag-location', text: locationText(diagnostic) }),
    ))
    : [create('p', { class: 'no-diagnostics', text: '无诊断。' })];
  const diagnosticsSection = create('section', { class: 'card-section' },
    create('h4', { text: `诊断（${plan.diagnostics.length}）` }),
    create('ul', { class: 'diagnostics' }, ...diagnosticItems),
  );

  const previewSection = create('section', { class: 'card-section' },
    create('h4', { text: '转换预览' }),
    create('pre', { class: 'markdown-preview', id: `preview-${index}`, tabindex: '0', text: plan.markdown || '（无正文）' }),
  );

  const resultText = result
    ? result.state === 'applied'
      ? `已应用此文件，写入 ${result.written.length} 个文件：${result.written.join('、')}`
      : '已跳过此文件，未写入任何文件。'
    : '';
  const fileResult = create('p', {
    class: 'result',
    id: `file-result-${index}`,
    role: 'status',
    'aria-live': 'polite',
    tabindex: '-1',
    text: resultText,
  });

  const applyPlanButton = create('button', {
    type: 'button',
    id: `apply-plan-${index}`,
    hidden: !state.updated.has(index),
    disabled: locked || plan.status === 'blocked',
    onclick: () => applyPlan(index),
    text: '确认应用此文件',
  });

  const article = create('article', { 'aria-labelledby': `file-title-${index}` },
    header,
    metadata,
    conflicts,
    decisionFieldset,
    attachmentFieldset,
    repreviewDetails,
    diagnosticsSection,
    previewSection,
    applyPlanButton,
    fileResult,
  );

  return create('li', {
    class: `file-card state-${currentState} status-${plan.status}`,
    id: `file-${index}`,
    dataset: {
      index: String(index),
      source: entry.source,
      state: currentState,
      status: plan.status,
      fidelity: plan.fidelity,
      integrity: plan.integrity,
    },
  }, article);
}

function renderList() {
  els.fileList.replaceChildren(...state.batch.entries.map((_, index) => buildCard(index)));
}

function renderCard(index) {
  const existing = document.querySelector(`#file-${index}`);
  const next = buildCard(index);
  if (existing) existing.replaceWith(next);
  else els.fileList.append(next);
}

function setDecision(index, decision) {
  state.decisions.set(index, decision);
  updateSummary();
}

function updateSummary() {
  if (!state.batch) {
    els.batchSummary.textContent = '尚未选择文件。';
    els.batchSummary.dataset.status = '';
    els.batchHint.textContent = '';
    els.applyBatch.disabled = true;
    return;
  }
  const entries = state.batch.entries;
  const states = entries.map((entry) => entryStateFor(entry, planFor(entry.index)));
  const confirmable = states.filter((value) => value === 'confirmable').length;
  const blocked = states.length - confirmable;
  const overall = blocked ? 'blocked' : state.batch.status;
  els.batchSummary.dataset.status = overall;
  els.batchSummary.textContent = `${STATUS_LABELS[overall]} · 共 ${entries.length} 个文件：${confirmable} 个可确认，${blocked} 个阻断${state.stale ? ' · 已逐项重新预览（批次需重新生成）' : ''}`;

  const missing = entries.filter((entry) => !state.decisions.has(entry.index));
  const blockedConfirmed = entries.some((entry) => state.decisions.get(entry.index) === 'confirmed' &&
    entryStateFor(entry, planFor(entry.index)) === 'blocked');
  if (state.stale) {
    els.batchHint.textContent = '已按单文件共享核心重新预览；共享批次预览接口目前只接收工作区，请应用该文件，或重新选择文件夹生成新批次。';
  } else if (state.appliedBatch) {
    els.batchHint.textContent = '批次确认与跳过已提交，结果见上方。';
  } else if (missing.length) {
    els.batchHint.textContent = `还需为 ${missing.length} 个文件明确选择确认或跳过。`;
  } else if (blockedConfirmed) {
    els.batchHint.textContent = '已阻断的文件不能确认，请改为跳过或重新预览。';
  } else {
    els.batchHint.textContent = '已为全部文件明确选择决定，可以确认应用批次。';
  }
  els.applyBatch.disabled = state.busy || state.stale || state.appliedBatch || missing.length > 0 || blockedConfirmed;
}

async function postJson(path, body) {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  if (!response.ok) throw new Error(data?.error ?? `本机原型服务返回 ${response.status}`);
  return data;
}

async function fileToBase64(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  const chunk = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk));
  }
  return btoa(binary);
}

async function handleFileSelection() {
  const files = Array.from(els.fileInput.files ?? []);
  if (!files.length) return;
  state.busy = true;
  els.uploadStatus.textContent = `正在读取 ${files.length} 个文件并调用共享导入核心生成批次预览…`;
  els.actionStatus.textContent = '';
  els.applyResult.textContent = '';
  els.applyResult.dataset.status = '';
  try {
    const payload = [];
    for (const file of files) {
      payload.push({
        relativePath: file.webkitRelativePath || file.name,
        base64: await fileToBase64(file),
      });
    }
    const data = await postJson('/api/select', { files: payload });
    state.batch = data.batch;
    state.updated.clear();
    state.decisions.clear();
    state.results.clear();
    state.stale = false;
    state.appliedBatch = false;
    renderList();
    updateSummary();
    els.uploadStatus.textContent = `已选择 ${data.staged.length} 个文件：${data.session.sourceFiles} 个原始导入文件，${data.staged.length - data.session.sourceFiles} 个伴随文件（例如 Markdown 相对附件）。`;
    els.actionStatus.textContent = '批次预览已生成，尚未写入隔离临时工作区。';
  } catch (error) {
    state.batch = null;
    els.fileList.replaceChildren();
    updateSummary();
    els.uploadStatus.textContent = `生成预览失败：${error instanceof Error ? error.message : String(error)}`;
  } finally {
    state.busy = false;
    els.fileInput.value = '';
    updateSummary();
  }
}

async function repreview(index) {
  if (state.busy || !state.batch) return;
  state.busy = true;
  els.actionStatus.textContent = '正在调用共享单文件预览重新生成计划…';
  const entry = state.batch.entries[index];
  const card = document.querySelector(`#file-${index}`);
  const publishAttachments = Array.from(card.querySelectorAll('input[type="checkbox"][data-attachment-id]:checked'))
    .map((input) => input.dataset.attachmentId);
  const id = document.querySelector(`#id-${index}`).value.trim();
  const slug = document.querySelector(`#slug-${index}`).value.trim();
  const overwrite = document.querySelector(`#overwrite-${index}`).checked;
  try {
    const data = await postJson('/api/repreview', {
      index,
      publishAttachments,
      ...(id ? { id } : {}),
      ...(slug ? { slug } : {}),
      ...(overwrite ? { overwrite: true } : {}),
    });
    state.updated.set(index, data.plan);
    state.decisions.delete(index);
    state.results.delete(index);
    state.stale = true;
    renderCard(index);
    updateSummary();
    els.actionStatus.textContent = `已重新预览 ${entry.source}：${STATUS_LABELS[data.plan.status]}，${FIDELITY_LABELS[data.plan.fidelity]}，诊断 ${data.plan.diagnostics.length} 项。`;
    const details = document.querySelector(`#details-${index}`);
    if (details) details.open = true;
    document.querySelector(`#repreview-${index}`)?.focus();
  } catch (error) {
    els.actionStatus.textContent = `重新预览失败：${error instanceof Error ? error.message : String(error)}`;
  } finally {
    state.busy = false;
    updateSummary();
  }
}

async function applyPlan(index) {
  if (state.busy || !state.batch) return;
  const plan = state.updated.get(index);
  if (!plan || plan.status === 'blocked') return;
  state.busy = true;
  els.actionStatus.textContent = '正在调用共享应用契约写入隔离临时工作区…';
  try {
    const data = await postJson('/api/apply-plan', { plan, confirm: plan.integrity });
    state.results.set(index, {
      state: data.result.status,
      written: data.result.written,
    });
    renderCard(index);
    updateSummary();
    els.actionStatus.textContent = `已应用 ${state.batch.entries[index].source}：写入 ${data.result.written.length} 个文件。`;
    document.querySelector(`#file-result-${index}`)?.focus();
  } catch (error) {
    els.actionStatus.textContent = `应用此文件失败：${error instanceof Error ? error.message : String(error)}`;
  } finally {
    state.busy = false;
    updateSummary();
  }
}

async function applyBatch() {
  if (state.busy || els.applyBatch.disabled || !state.batch) return;
  state.busy = true;
  els.actionStatus.textContent = '正在调用共享批次应用契约原子写入隔离临时工作区…';
  const decisions = state.batch.entries.map((entry) => {
    const decision = state.decisions.get(entry.index);
    if (decision === 'skipped') return { index: entry.index, state: 'skipped' };
    return { index: entry.index, state: 'confirmed', integrity: entry.plan.integrity };
  });
  try {
    const data = await postJson('/api/apply-batch', { batch: state.batch, decisions });
    state.appliedBatch = true;
    for (const applied of data.result.entries) {
      state.results.set(applied.index, { state: applied.state, written: applied.written });
    }
    renderList();
    updateSummary();
    els.applyResult.dataset.status = data.result.status;
    els.applyResult.textContent = data.result.status === 'applied'
      ? `批次已应用：写入 ${data.result.written.length} 个文件：${data.result.written.join('、')}`
      : '批次已跳过：未写入任何文件。';
    els.actionStatus.textContent = `批次处理完成：${data.result.status === 'applied' ? '已应用' : '已跳过'}。`;
    els.applyResult.focus();
  } catch (error) {
    els.applyResult.dataset.status = 'error';
    els.applyResult.textContent = `批次应用失败：${error instanceof Error ? error.message : String(error)}`;
    els.actionStatus.textContent = '批次应用失败，隔离工作区保持不变。';
  } finally {
    state.busy = false;
    updateSummary();
  }
}

els.fileInput.addEventListener('change', handleFileSelection);
els.applyBatch.addEventListener('click', applyBatch);
updateSummary();
