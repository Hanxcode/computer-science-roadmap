import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { posix } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';

import { checkDependencies, git, verifyDelivery } from './agent-evidence.ts';

interface Assignment {
  ticket: string;
  owner: string;
  previousOwner?: string;
  base: string;
  paths: string[];
  progress?: string;
  verified?: string;
  verifiedAt?: string;
  next?: string;
}

function workspacePath(path: string) {
  const relative = posix.normalize(path.replaceAll('\\', '/')).replace(/\/$/, '');
  if (!path.trim() || !relative || /^([A-Za-z]:|\/|\.\.(\/|$))/.test(relative)) {
    throw new Error(`路径超出工作区 ${path}`);
  }
  return relative;
}

function changes(base: string) {
  const files = [
    git('diff', '--name-only', '--no-renames', '-z', base, 'HEAD'),
    git('diff', '--name-only', '--no-renames', '-z'),
    git('diff', '--cached', '--name-only', '--no-renames', '-z'),
    git('ls-files', '--others', '--exclude-standard', '-z'),
  ];
  return [...new Set(files.flatMap(group => group.split('\0')).filter(Boolean))];
}

function requireOwner(active: Assignment | null, ticket: string, owner: string): asserts active is Assignment {
  if (!active || active.ticket !== ticket || active.owner !== owner) {
    throw new Error('写入者不匹配。使用 status 核对工单和写入者');
  }
}

function status(db: DatabaseSync): Assignment | null {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'assignment'").get()) return null;
  const row = db.prepare('SELECT data FROM assignment WHERE id = 1').get();
  return row ? JSON.parse(String(row.data)) : null;
}

function describe(active: Assignment) {
  return { ...active, head: git('rev-parse', 'HEAD'), changes: changes(active.base) };
}

function checkScope(active: Assignment, files: string[]) {
  for (const file of files) {
    if (!active.paths.some(root => root === '.' || file === root || file.startsWith(root + '/'))) {
      throw new Error(`超出写入范围 ${file}`);
    }
  }
}

function save(db: DatabaseSync, active: Assignment) {
  const record = describe(active);
  checkScope(active, record.changes);
  db.prepare('INSERT OR REPLACE INTO assignment VALUES (1, ?)').run(JSON.stringify(active));
  db.exec('COMMIT');
  return record;
}

function verifyExit(owner: string, confirmed: boolean) {
  if (!owner.startsWith('ctx_')) {
    if (!confirmed) throw new Error('须确认本地写入者退出后再交接（--confirmed-exit）');
    return;
  }
  const command = process.env.ORCA_CLI_COMMAND || 'orca';
  const output = execFileSync(command, [
    'orchestration', 'worker-show', '--environment', 'local', '--dispatch', owner, '--json',
  ], { encoding: 'utf8', timeout: 15_000 });
  const { ok, result } = JSON.parse(output);
  if (!ok || result?.dispatchId !== owner || result.liveness !== 'exited' ||
      result.terminalState !== 'released' || !['stopped', 'failed', 'succeeded'].includes(result.state)) {
    throw new Error(`未确认 ${owner} 已退出并释放，接手者只读`);
  }
}

function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      owner: { type: 'string' }, path: { type: 'string', multiple: true },
      progress: { type: 'string' }, verified: { type: 'string' }, next: { type: 'string' },
      from: { type: 'string' }, 'confirmed-exit': { type: 'boolean' },
    },
  });
  const [action, ticket] = positionals;
  const location = git('rev-parse', '--path-format=absolute', '--git-path', 'agent-handoff.sqlite');
  const readOnly = action === 'status' || action === 'check';
  if (readOnly && !existsSync(location)) {
    if (action === 'status') return null;
    throw new Error('当前没有写入者');
  }
  const db = new DatabaseSync(location, { readOnly, timeout: 5000 });
  try {
    if (!readOnly) {
      db.exec('BEGIN IMMEDIATE');
      db.exec('CREATE TABLE IF NOT EXISTS assignment (id INTEGER PRIMARY KEY, data TEXT NOT NULL)');
    }
    const active = status(db);
    if (action === 'status') return active && describe(active);
    const owner = values.owner?.trim();
    if (!owner || positionals.length !== 2) throw new Error('需要工单编号及 --owner');
    const paths = (values.path ?? []).map(workspacePath);
    if (action === 'claim') {
      if (active) throw new Error(`工单 ${active.ticket} 已有写入者 ${active.owner}`);
      if (!paths.length) throw new Error('需要 --path 声明写入范围');
      const file = checkDependencies(ticket);
      return save(db, { ticket, owner, base: git('rev-parse', 'HEAD'), paths: [...paths, file] });
    }
    if (action === 'takeover') {
      requireOwner(active, ticket, values.from ?? '');
      if (active.owner === owner) throw new Error('接手人须使用新的写入者标识');
      verifyExit(active.owner, values['confirmed-exit'] === true);
      return save(db, {
        ...active, previousOwner: active.owner, owner,
        verified: active.verified ?? '没有已记录的验证',
        next: active.next ?? '核对已有改动与测试，补做验证后再继续',
      });
    }
    requireOwner(active, ticket, owner);
    if (action === 'note') {
      const { progress, verified, next } = values;
      if (!progress?.trim() || !verified?.trim() || !next?.trim()) {
        throw new Error('交接需提供 --progress、--verified 和 --next');
      }
      return save(db, { ...active, progress, verified, verifiedAt: git('rev-parse', 'HEAD'), next });
    }
    if (action === 'check' || action === 'finish') {
      const current = describe(active);
      checkScope(active, [...current.changes, ...paths]);
      if (action === 'finish') {
        const evidence = verifyDelivery(ticket, active.base);
        const remoteHead = git('ls-remote', 'origin', 'refs/heads/main').split('\t')[0];
        if (git('rev-parse', 'HEAD') !== current.head || git('status', '--porcelain')) {
          throw new Error('工作区版本已改变或存在未提交的修改，请先核对');
        }
        if (remoteHead !== current.head) throw new Error('请先核对远端并推送结单记录至 origin/main');
        db.exec('DELETE FROM assignment WHERE id = 1');
        db.exec('COMMIT');
        return { ...current, evidence };
      }
      return current;
    }
    throw new Error(`无法识别操作 ${action}`);
  } finally {
    db.close();
  }
}

try {
  console.log(JSON.stringify(main(), null, 2));
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 2;
}
