import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';

const issues = '.scratch/computer-science-roadmap/issues';

export function git(...args: string[]) {
  return execFileSync('git', args, { encoding: 'utf8' }).trimEnd();
}

function readTicket(id: string, revision = 'HEAD') {
  const files = readdirSync(issues).filter(name => name.startsWith(id + '-') && name.endsWith('.md'));
  if (!/^\d{2,}$/.test(id) || files.length !== 1) throw new Error(`工单 ${id} 缺失或不唯一`);
  const file = `${issues}/${files[0]}`;
  const [body, comments = ''] = git('show', `${revision}:${file}`).split(/^## Comments\s*$/m);
  const status = body.match(/^(?:\*\*)?Status:(?:\*\*)?\s*(\S+)/m)?.[1];
  const blocked = body.match(/^(?:\*\*)?Blocked by:(?:\*\*)?[ \t]*(.*)$/m)?.[1];
  const proof = body.match(/^(?:\*\*)?Proof:(?:\*\*)?[ \t]*(.+)$/m)?.[1]?.trim();
  if (proof && !/^[a-z0-9-]+$/.test(proof)) throw new Error(`工单 ${id} 的 Proof 名称无效`);
  const deployment = body.match(/^(?:\*\*)?Deployment:(?:\*\*)?[ \t]*(\S+)/m)?.[1];
  const tasks = [...body.matchAll(/^[ \t]*(?:[-*+]|\d+[.)])\s+\[([ xX])\][ \t]+(.+)$/gm)]
    .map(([, mark, text]) => ({ checked: mark !== ' ', text: text.trim() }));
  const runs = [...comments.matchAll(/https:\/\/github\.com\/Hanxcode\/computer-science-roadmap\/actions\/runs\/(\d+)/gi)];
  return { id, file, status, blocked, proof, deployment, tasks, comments, run: runs.at(-1)?.[1] };
}

type Ticket = ReturnType<typeof readTicket>;

function requireCompletion(ticket: Ticket) {
  const gaps: string[] = [];
  if (ticket.status !== 'done') gaps.push('状态尚未 done');
  if (!ticket.tasks.length || ticket.tasks.some(task => !task.checked)) gaps.push('验收项未全部勾选');
  if (!ticket.run) gaps.push('缺少 GitHub Actions 验证链接');
  if (gaps.length) throw new Error(`工单 ${ticket.id} 仍缺完成证据，${gaps.join('，')}`);
  return ticket.run!;
}

function dependencies(ticket: Ticket) {
  if (!ticket.blocked || ticket.blocked.startsWith('None')) return;
  for (const part of ticket.blocked.split(/[、,，](?=\s*\d{2,}\b)/)) {
    const dep = part.trim().match(/^\d{2,}\b/)?.[0];
    if (!dep || dep === ticket.id) throw new Error(`工单 ${ticket.id} 的阻塞关系无法识别`);
    evidence(readTicket(dep), 'dependency');
  }
}

export function checkDependencies(id: string) {
  const ticket = readTicket(id);
  if (ticket.status !== 'ready-for-agent') throw new Error(`工单 ${id} 当前状态不可认领`);
  dependencies(ticket);
  return ticket.file;
}

function implementationAt(revision: string) {
  return git('log', '-1', '--format=%H', revision, '--', '.', `:(exclude)${issues}/**`);
}

// Existing proof tickets predate the optional Proof: field on new tickets.
const originalProofs: Record<string, string> = {
  '07': 'search', '15': 'pdf', '17': 'docx', '20': 'local-ui', '21': 'import-limits',
};

interface Sample {
  file: string;
  sha256: string;
}

function sampleMatches(revision: string, directory: string, sample: Sample) {
  const bytes = execFileSync('git', ['show', `${revision}:${directory}/${sample.file}`]);
  return createHash('sha256').update(bytes).digest('hex') === sample.sha256;
}

function verifyProof(ticket: Ticket, implementation: string) {
  const name = ticket.proof ?? originalProofs[ticket.id];
  if (!name) return;
  const folder = `docs/${name}-proof`;
  const generated = name === 'import-limits';
  const results = generated ? `${folder}/results.json` : `${folder}/prototype/evidence/results.json`;
  const samples = generated
    ? ['scripts/measure-import-limits.ts', 'docs/pdf-proof/fixtures', 'docs/docx-proof/fixtures']
    : [name === 'search' ? 'src/content' : `${folder}/fixtures`];
  const recorded = git('log', '-1', '--format=%H', implementation, '--', results);
  const stale = `工单 ${ticket.id} 的原型样例与结果版本不一致，请复跑 proof:${name}`;
  if (!recorded || samples.some(path => !git('ls-tree', implementation, '--', path)) ||
      git('diff', '--name-only', recorded, implementation, '--', ...samples, `${folder}/prototype`)) {
    throw new Error(stale);
  }
  const report = JSON.parse(git('show', `${implementation}:${results}`));
  const failed = `工单 ${ticket.id} 的原型验证失败`;
  if (report.failures?.length || report.assertions?.fixtureHashesMatch === false) throw new Error(failed);
  if (name === 'search') {
    const queries = new Set(report.runs?.map((run: { query: string }) => run.query));
    if (!Array.isArray(report.failures) || !report.queries?.length ||
        !report.queries.every((query: string) => queries.has(query))) throw new Error(failed);
    return;
  }
  if (generated) {
    if (!report.cases?.length) throw new Error(failed);
    return;
  }
  const files: Sample[] = report.fixtures?.files ?? report.fixtures;
  const directory = name === 'local-ui' ? `${folder}/fixtures/selection` : `${folder}/fixtures`;
  if (!Array.isArray(files) || !files.length) throw new Error(failed);
  if (!files.every(sample => sampleMatches(implementation, directory, sample))) throw new Error(stale);
}

function githubRun(...args: string[]) {
  return execFileSync(process.env.GH_CLI_COMMAND || 'gh', [
    'run', ...args, '--repo', 'Hanxcode/computer-science-roadmap',
  ], { encoding: 'utf8', timeout: 30_000 }).trim();
}

function checkRun(ticket: Ticket, runId: string, implementation: string, expectedHead?: string) {
  const { id } = ticket;
  const run = JSON.parse(githubRun('view', runId, '--json', 'databaseId,headSha,status,conclusion,workflowName,jobs'));
  if (String(run.databaseId) !== runId || !/^[0-9a-f]{40}$/.test(run.headSha) ||
      (expectedHead && run.headSha !== expectedHead) || implementationAt(run.headSha) !== implementation) {
    return `运行 ${runId} 不对应工单 ${id} 的最终实现提交 ${implementation}`;
  }
  const passed = (name: string) => run.jobs?.some((job: { name: string; conclusion: string }) =>
    job.name === name && job.conclusion === 'success');
  if (run.workflowName !== 'Verify and deploy' || run.status !== 'completed' || !passed('Verify site')) {
    return `工单 ${id} 的运行 ${runId} 验证尚未通过`;
  }
  if (run.conclusion !== 'success' || (ticket.deployment !== 'optional' && !passed('Deploy to GitHub Pages'))) {
    return `工单 ${id} 的运行 ${runId} 缺少成功部署`;
  }
}

function evidence(ticket: Ticket, role: 'dependency' | 'current') {
  const runId = requireCompletion(ticket);
  const closed = git('log', '-1', '--format=%H', '--', ticket.file);
  const implementation = implementationAt(closed);
  const recorded = [...ticket.comments.matchAll(/`([0-9a-f]{7,40})`/g)];
  if (!implementation || !recorded.some(match => implementation.startsWith(match[1]))) {
    throw new Error(`工单 ${ticket.id} 评论缺少最终实现提交 ${implementation}`);
  }
  verifyProof(ticket, implementation);
  const gap = checkRun(ticket, runId, implementation);
  if (!gap) return { implementation, runId, closed };
  if (role === 'current') throw new Error(gap);

  // Some older tickets linked an earlier run before the closing push deployed the final code.
  const closingRun = githubRun('list', '--commit', closed, '--workflow', 'ci.yml', '--event', 'push',
    '--branch', 'main', '--status', 'success', '--limit', '1', '--json', 'databaseId', '--jq', '.[0].databaseId');
  if (!/^\d+$/.test(closingRun)) throw new Error(gap);
  const closingGap = checkRun(ticket, closingRun, implementation, closed);
  if (closingGap) throw new Error(closingGap);
  return { implementation, runId: closingRun, closed };
}

export function verifyDelivery(id: string, base: string) {
  const ticket = readTicket(id);
  const original = readTicket(id, base);
  if (original.blocked !== ticket.blocked || original.proof !== ticket.proof || original.deployment !== ticket.deployment) {
    throw new Error(`工单 ${id} 认领时的依赖、原型或部署要求发生变化`);
  }
  const remaining = ticket.tasks.map(task => task.text);
  for (const task of original.tasks) {
    const index = remaining.indexOf(task.text);
    if (index < 0) throw new Error(`工单 ${id} 缺少认领时的验收项 ${task.text}`);
    remaining.splice(index, 1);
  }
  const delivery = evidence(ticket, 'current');
  if (delivery.implementation !== implementationAt('HEAD') || base === delivery.implementation ||
      git('merge-base', base, delivery.implementation) !== base) {
    throw new Error(`工单 ${id} 需要验证认领后最新的实现提交`);
  }
  dependencies(ticket);
  return delivery;
}
