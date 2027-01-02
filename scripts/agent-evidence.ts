import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';

const issues = '.scratch/computer-science-roadmap/issues';

export function git(...args: string[]) {
  return execFileSync('git', args, { encoding: 'utf8' }).trimEnd();
}

function readTicket(id: string) {
  const files = readdirSync(issues).filter(name => name.startsWith(id + '-') && name.endsWith('.md'));
  if (!/^\d{2,}$/.test(id) || files.length !== 1) throw new Error(`工单 ${id} 缺失或不唯一`);
  const file = `${issues}/${files[0]}`;
  const [body, comments = ''] = git('show', `HEAD:${file}`).split(/^## Comments\s*$/m);
  const status = body.match(/^(?:\*\*)?Status:(?:\*\*)?\s*(\S+)/m)?.[1];
  const blocked = body.match(/^(?:\*\*)?Blocked by:(?:\*\*)?[ \t]*(.*)$/m)?.[1];
  const proof = body.match(/^(?:\*\*)?Proof:(?:\*\*)?[ \t]*(.+)$/m)?.[1]?.trim();
  if (proof && !/^[a-z0-9-]+$/.test(proof)) throw new Error(`工单 ${id} 的 Proof 名称无效`);
  const tasks = [...body.matchAll(/^\s*[-*] \[([ xX])\][ \t]+\S/gm)];
  const runs = [...comments.matchAll(/https:\/\/github\.com\/Hanxcode\/computer-science-roadmap\/actions\/runs\/(\d+)/gi)];
  return { id, file, status, blocked, proof, tasks, comments, run: runs.at(-1)?.[1] };
}

type Ticket = ReturnType<typeof readTicket>;

function requireCompletion(ticket: Ticket) {
  const gaps: string[] = [];
  if (ticket.status !== 'done') gaps.push('状态尚未 done');
  if (!ticket.tasks.length || ticket.tasks.some(task => task[1] === ' ')) gaps.push('验收项未全部勾选');
  if (!ticket.run) gaps.push('缺少 GitHub Actions 验证链接');
  if (gaps.length) throw new Error(`工单 ${ticket.id} 仍缺完成证据，${gaps.join('，')}`);
  return ticket.run!;
}

function dependencies(ticket: Ticket) {
  if (!ticket.blocked || ticket.blocked.startsWith('None')) return;
  for (const part of ticket.blocked.split(/[、,，]/)) {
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

function verifyProof(ticket: Ticket, implementation: string) {
  const name = ticket.proof ?? originalProofs[ticket.id];
  if (!name) return;
  const folder = `docs/${name}-proof`;
  const generated = name === 'import-limits';
  const results = generated ? `${folder}/results.json` : `${folder}/prototype/evidence/results.json`;
  let samples = `${folder}/fixtures`;
  if (name === 'search') samples = 'src/content';
  if (generated) samples = 'scripts/measure-import-limits.ts';
  const recorded = git('log', '-1', '--format=%H', implementation, '--', results);
  if (!recorded || !git('ls-tree', implementation, '--', samples) ||
      git('diff', '--name-only', recorded, implementation, '--', samples, `${folder}/prototype`)) {
    throw new Error(`工单 ${ticket.id} 的原型样例与结果版本不一致，请复跑 proof:${name}`);
  }
  const report = JSON.parse(git('show', `${implementation}:${results}`));
  const samplesRecorded = report.queries ?? report.cases ?? report.fixtures;
  if (!samplesRecorded || !Object.keys(samplesRecorded).length || report.failures?.length ||
      report.assertions?.fixtureHashesMatch === false) {
    throw new Error(`工单 ${ticket.id} 的原型验证失败`);
  }
}

function githubRun(...args: string[]) {
  return execFileSync(process.env.GH_CLI_COMMAND || 'gh', [
    'run', ...args, '--repo', 'Hanxcode/computer-science-roadmap',
  ], { encoding: 'utf8', timeout: 30_000 }).trim();
}

function checkRun(id: string, runId: string, implementation: string, expectedHead?: string) {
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
  if (run.conclusion !== 'success' || !passed('Deploy to GitHub Pages')) {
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
  const gap = checkRun(ticket.id, runId, implementation);
  if (!gap) return { implementation, runId, closed };
  if (role === 'current') throw new Error(gap);

  // Some older tickets linked an earlier run before the closing push deployed the final code.
  const closingRun = githubRun('list', '--commit', closed, '--workflow', 'ci.yml', '--event', 'push',
    '--branch', 'main', '--status', 'success', '--limit', '1', '--json', 'databaseId', '--jq', '.[0].databaseId');
  if (!/^\d+$/.test(closingRun)) throw new Error(gap);
  const closingGap = checkRun(ticket.id, closingRun, implementation, closed);
  if (closingGap) throw new Error(closingGap);
  return { implementation, runId: closingRun, closed };
}

export function verifyDelivery(id: string, base: string) {
  const ticket = readTicket(id);
  const delivery = evidence(ticket, 'current');
  if (delivery.implementation !== implementationAt('HEAD') || base === delivery.implementation ||
      git('merge-base', base, delivery.implementation) !== base) {
    throw new Error(`工单 ${id} 需要验证认领后最新的实现提交`);
  }
  dependencies(ticket);
  return delivery;
}
