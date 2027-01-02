import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const cli = fileURLToPath(new URL('../scripts/agent-handoff.ts', import.meta.url));
const execute = promisify(execFile);

function project(t: TestContext, id: string) {
  const cwd = mkdtempSync(join(tmpdir(), 'roadmap-agent-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Test Coordinator');
  git('config', 'user.email', 'test@example.com');
  git('config', 'core.autocrlf', 'false');
  const origin = join(cwd, '.git', 'origin.git');
  git('init', '-q', '--bare', origin);
  git('remote', 'add', 'origin', origin);
  const issues = join(cwd, '.scratch/computer-science-roadmap/issues');
  mkdirSync(issues, { recursive: true });
  const ticket = join(issues, id + '-work.md');
  writeFileSync(ticket, '**Blocked by:** None (can start immediately)\n**Status:** ready-for-agent\n- [ ] 已验证\n');
  function commit(message: string) {
    git('add', '.');
    git('commit', '-qm', message);
    return git('rev-parse', 'HEAD');
  }
  const base = commit('set up tickets');
  const run = (...args: string[]) => execute(process.execPath, [cli, ...args], { cwd });
  const status = async () => JSON.parse((await run('status')).stdout);
  const push = () => git('push', '-q', 'origin', 'main');
  return { cwd, git, ticket, commit, base, run, status, push };
}

test('two simultaneous claims have one writer, and only its paths pass the preflight', async (t) => {
  const { status, run, git } = project(t, '11');
  const results = await Promise.allSettled(['first', 'second'].map((owner) =>
    run('claim', '11', '--owner', owner, '--path', 'src'),
  ));
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
  const { owner } = await status();
  const other = owner === 'first' ? 'second' : 'first';
  await assert.rejects(run('check', '11', '--owner', other), /写入者/);
  await assert.rejects(run('check', '11', '--owner', owner, '--path', 'src-extra/a.ts'), /超出/);
  await run('check', '11', '--owner', owner, '--path', 'src/a.ts');
  assert.equal(git('status', '--porcelain'), '');
});

test('a claim cannot strand unrelated pending files outside its scope', async (t) => {
  const { status, run, cwd } = project(t, '23');
  writeFileSync(join(cwd, 'existing.txt'), 'preserve this work');
  await assert.rejects(run('claim', '23', '--owner', 'first', '--path', 'src'), /超出.*existing.txt/);
  assert.equal(await status(), null);
  await run('claim', '23', '--owner', 'first', '--path', 'existing.txt');
});

test('an interrupted 22 keeps its baseline, pending changes, verification and next step on handoff', async (t) => {
  const { status, run, base, cwd, git } = project(t, '22');
  await run('claim', '22', '--owner', 'local-first', '--path', 'tests', '--path', 'batch.ts');
  writeFileSync(join(cwd, 'batch.ts'), '逐项审批');
  git('add', 'batch.ts');
  mkdirSync(join(cwd, 'tests'));
  writeFileSync(join(cwd, 'tests/batch.test.ts'), '三组测试');
  await run('note', '22', '--owner', 'local-first', '--progress', '已添加逐项选项和三组测试',
    '--verified', '单批预览通过', '--next', '复跑核心测试，接入本机服务');
  const transfer = ['takeover', '22', '--from', 'local-first', '--owner', 'local-second'];
  await assert.rejects(run(...transfer), /确认.*退出/);
  await run(...transfer, '--confirmed-exit');
  const current = await status();
  assert.equal(current.base, base);
  assert.equal(current.verifiedAt, base);
  assert.equal(current.previousOwner, 'local-first');
  assert.equal(current.owner, 'local-second');
  assert.equal(current.progress, '已添加逐项选项和三组测试');
  assert.equal(current.verified, '单批预览通过');
  assert.equal(current.next, '复跑核心测试，接入本机服务');
  assert.deepEqual(current.changes.sort(), ['batch.ts', 'tests/batch.test.ts']);
  await assert.rejects(run(...transfer, '--confirmed-exit'), /写入者/);
  await assert.rejects(run('check', '22', '--owner', 'local-first'), /写入者/);
  await run('check', '22', '--owner', 'local-second', '--path', 'tests/batch.test.ts');
  assert.equal(git('show', ':batch.ts'), '逐项审批');
});

test('11 cannot be taken from an Orca writer until the exact dispatch has exited and been released', async (t) => {
  const { cwd, run, commit, status } = project(t, '11');
  // Use Node as a local stand-in for the Orca executable. It receives the same argv.
  writeFileSync(join(cwd, 'orchestration'), `
    const args = process.argv.slice(2);
    if (args[0] !== 'worker-show' || !args.includes('--json') || !args.includes('ctx_original')) process.exit(1);
    console.log(process.env.WORKER_RESULT);
  `);
  commit('local Orca command');
  await run('claim', '11', '--owner', 'ctx_original', '--path', 'src');
  const takeover = (state: string, liveness: string, terminalState: string, dispatchId = 'ctx_original') =>
    execute(process.execPath, [cli, 'takeover', '11', '--from', 'ctx_original', '--owner', 'coordinator', '--confirmed-exit'], {
      cwd,
      env: {
        ...process.env, ORCA_CLI_COMMAND: process.execPath,
        WORKER_RESULT: JSON.stringify({ ok: true, result: { dispatchId, state, liveness, terminalState } }),
      },
    });
  await assert.rejects(takeover('ready', 'alive', 'active'), /只读/);
  await assert.rejects(takeover('stopped', 'unverifiable', 'released'), /只读/);
  await assert.rejects(takeover('stopped', 'exited', 'released', 'ctx_other'), /只读/);
  assert.equal((await status()).owner, 'ctx_original');
  await takeover('stopped', 'exited', 'released');
  assert.equal((await status()).owner, 'coordinator');
  assert.match((await status()).next, /核对/);
});

test('07 cannot release 08 with an open checklist or missing verification, even after a coordinator marks it done', async (t) => {
  const { status, run, ticket, commit } = project(t, '07');
  writeFileSync(join(ticket, '..', '08-search.md'),
    '**Blocked by:** 07 — 原型\n**Status:** ready-for-agent\n- [ ] 上线\n');
  commit('search depends on its proof');
  const claim08 = () => run('claim', '08', '--owner', 'next', '--path', 'src');
  await assert.rejects(claim08(), /07.*验收/);
  await run('claim', '07', '--owner', 'proof', '--path', 'src');
  writeFileSync(ticket, '**Blocked by:** None (can start immediately)\n**Status:** done\n- [ ] 已验证\n## Comments\n- [x] 样例\n');
  commit('prematurely mark 07 done');
  await assert.rejects(run('finish', '07', '--owner', 'proof'), /07.*验收.*验证/);
  assert.equal((await status()).ticket, '07');
  await assert.rejects(claim08(), /已有写入者/);
});

function closeTicket(ticket: string, implementation: string) {
  writeFileSync(ticket, [
    '**Blocked by:** None (can start immediately)', '**Status:** done', '- [x] 已验证', '## Comments',
    '实现 `' + implementation.slice(0, 7) + '` [CI](https://github.com/Hanxcode/computer-science-roadmap/actions/runs/42)',
  ].join('\n'));
}

function withRun(cwd: string, headSha: string, deploy = 'success', verify = 'success') {
  const run = {
    headSha, databaseId: 42, status: 'completed', conclusion: 'success', workflowName: 'Verify and deploy',
    jobs: [{ name: 'Verify site', conclusion: verify }, { name: 'Deploy to GitHub Pages', conclusion: deploy }],
  };
  return (...args: string[]) => execute(process.execPath, [cli, ...args], {
    cwd, env: { ...process.env, GH_CLI_COMMAND: process.execPath, RUN_RESULT: JSON.stringify(run) },
  });
}

test('only successful verification and deployment of the final implementation releases the next ticket', async (t) => {
  const { status, run, ticket, cwd, base, commit, push } = project(t, '23');
  writeFileSync(join(ticket, '..', '24-work.md'), 'Blocked by: 23 — 交接\nStatus: ready-for-agent\n- [ ] 扩容');
  writeFileSync(join(cwd, 'run'), 'console.log(process.env.RUN_RESULT)');
  commit('next ticket and local stand-in for gh run view');
  await run('claim', '23', '--owner', 'first', '--path', 'script.ts');
  writeFileSync(join(cwd, 'script.ts'), 'implementation');
  const implementation = commit('implement');
  closeTicket(ticket, implementation);
  commit('close ticket separately');
  const finish = ['finish', '23', '--owner', 'first'];
  await assert.rejects(withRun(cwd, base)(...finish), /实现提交/);
  await assert.rejects(withRun(cwd, implementation, 'success', 'failure')(...finish), /验证尚未通过/);
  await assert.rejects(withRun(cwd, implementation, 'skipped')(...finish), /部署/);
  assert.equal((await status()).owner, 'first');
  const verified = withRun(cwd, implementation);
  writeFileSync(join(cwd, 'script.ts'), 'unverified change');
  await assert.rejects(verified(...finish), /未提交/);
  writeFileSync(join(cwd, 'script.ts'), 'implementation');
  await assert.rejects(verified(...finish), /推送/);
  push();
  const { stdout } = await verified(...finish);
  assert.equal(JSON.parse(stdout).evidence.implementation, implementation);
  assert.equal(await status(), null);
  const next = ['claim', '24', '--owner', 'second', '--path', 'tests'];
  await assert.rejects(withRun(cwd, base)(...next), /实现提交/);
  await verified(...next);
});

test('a dependency with an older link can use the successful push of its exact closing record', async (t) => {
  const { status, run, ticket, cwd, commit } = project(t, '06');
  writeFileSync(join(ticket, '..', '07-work.md'), 'Blocked by: 06 — 首页、导航与内容\nStatus: ready-for-agent\n');
  writeFileSync(join(cwd, 'run'), `
    const args = process.argv.slice(2);
    const closed = process.env.CLOSURE;
    if (args[0] === 'list' && args[args.indexOf('--commit') + 1] === closed) console.log('43');
    else console.log(JSON.stringify({
      headSha: closed, databaseId: Number(args[1]), status: 'completed', workflowName: 'Verify and deploy',
      conclusion: 'success', jobs: [{ name: 'Verify site', conclusion: 'success' },
        { name: 'Deploy to GitHub Pages', conclusion: args[1] === '43' ? 'success' : 'skipped' }],
    }));
  `);
  const implementation = commit('implement 06');
  closeTicket(ticket, implementation);
  const closed = commit('record 06 with the earlier link');
  const next = ['claim', '07', '--owner', 'next', '--path', 'src'];
  await execute(process.execPath, [cli, ...next], {
    cwd, env: { ...process.env, GH_CLI_COMMAND: process.execPath, CLOSURE: closed },
  });
  assert.equal((await status()).ticket, '07');
  closeTicket(join(ticket, '..', '07-work.md'), implementation);
  commit('silently drop dependency');
  await assert.rejects(run('finish', '07', '--owner', 'next'), /认领.*依赖/);
});

test('only tickets explicitly scoped to verification can finish with deployment skipped', async (t) => {
  const { run, ticket, cwd, commit, push } = project(t, '25');
  writeFileSync(join(cwd, 'run'), 'console.log(process.env.RUN_RESULT)');
  writeFileSync(ticket, 'Deployment: optional\nStatus: ready-for-agent\n- [ ] 已验证');
  commit('verification only');
  await run('claim', '25', '--owner', 'writer', '--path', 'script.ts');
  writeFileSync(join(cwd, 'script.ts'), 'implementation');
  const implementation = commit('implement');
  writeFileSync(ticket, 'Deployment: optional\nStatus: done\n- [x] 已验证\n## Comments\n`' + implementation +
    '` https://github.com/Hanxcode/computer-science-roadmap/actions/runs/42');
  commit('complete verification');
  push();
  await withRun(cwd, implementation, 'skipped')('finish', '25', '--owner', 'writer');
});

test('a later change to the 07 proof sample needs refreshed results even if site CI succeeded', async (t) => {
  const { status, run, ticket, cwd, commit, push } = project(t, '07');
  writeFileSync(join(cwd, 'run'), 'console.log(process.env.RUN_RESULT)');
  commit('local gh');
  await run('claim', '07', '--owner', 'proof', '--path', 'docs', '--path', 'src');
  const results = join(cwd, 'docs/search-proof/prototype/evidence');
  mkdirSync(results, { recursive: true });
  mkdirSync(join(cwd, 'src/content'), { recursive: true });
  writeFileSync(join(results, 'results.json'), JSON.stringify({ failures: [], queries: ['并发'] }));
  writeFileSync(join(cwd, 'src/content/sample.md'), '并发');
  commit('record proof');
  writeFileSync(join(cwd, 'src/content/sample.md'), '并发与线程池');
  const revised = commit('change the sample');
  closeTicket(ticket, revised);
  commit('close 07');
  const finish = ['finish', '07', '--owner', 'proof'];
  await assert.rejects(withRun(cwd, revised)(...finish), /原型.*样例/);
  assert.equal((await status()).ticket, '07');
  writeFileSync(join(results, 'results.json'), JSON.stringify({ queries: ['线程池'] }));
  const empty = commit('empty proof');
  closeTicket(ticket, empty);
  commit('correct the evidence comment');
  await assert.rejects(withRun(cwd, empty)(...finish), /原型验证失败/);
  writeFileSync(join(results, 'results.json'), JSON.stringify({
    failures: [], queries: ['线程池'], runs: [{ query: '线程池', hits: [] }],
  }));
  const current = commit('refresh proof');
  closeTicket(ticket, current);
  commit('record the final evidence');
  push();
  await withRun(cwd, current)(...finish);
});

test('removing required items or leaving numbered tasks open blocks release', async (t) => {
  const { ticket, cwd, commit, run, push } = project(t, '25');
  writeFileSync(join(cwd, 'run'), 'console.log(process.env.RUN_RESULT)');
  writeFileSync(ticket, 'Status: ready-for-agent\n- [ ] 已验证\n1. [ ] 保留验收\n');
  commit('original checklist');
  await run('claim', '25', '--owner', 'writer', '--path', 'script.ts');
  writeFileSync(join(cwd, 'script.ts'), 'implementation');
  const implementation = commit('implement');
  const finish = () => withRun(cwd, implementation)('finish', '25', '--owner', 'writer');
  const close = (extra: string) => {
    writeFileSync(ticket, 'Status: done\n- [x] 已验证\n' + extra + '\n## Comments\n`' + implementation +
      '` https://github.com/Hanxcode/computer-science-roadmap/actions/runs/42');
    commit('update checklist');
    push();
  };
  close('');
  await assert.rejects(finish(), /认领.*验收/);
  close('1. [ ] 保留验收');
  await assert.rejects(finish(), /验收项未全部勾选/);
});

test('a proof cannot reuse the old file hash after updating its sample and report together', async (t) => {
  const { run, ticket, cwd, commit, push } = project(t, '15');
  writeFileSync(join(cwd, 'run'), 'console.log(process.env.RUN_RESULT)');
  commit('local gh');
  await run('claim', '15', '--owner', 'proof', '--path', 'docs');
  const folder = join(cwd, 'docs/pdf-proof');
  mkdirSync(join(folder, 'fixtures'), { recursive: true });
  mkdirSync(join(folder, 'prototype/evidence'), { recursive: true });
  writeFileSync(join(folder, 'fixtures/sample.pdf'), 'revised');
  writeFileSync(join(folder, 'prototype/evidence/results.json'), JSON.stringify({
    fixtures: [{ file: 'sample.pdf', sha256: '0'.repeat(64) }], assertions: { fixtureHashesMatch: true },
  }));
  const implementation = commit('stale proof');
  closeTicket(ticket, implementation);
  commit('close 15');
  push();
  await assert.rejects(withRun(cwd, implementation)('finish', '15', '--owner', 'proof'), /原型.*样例/);
});
