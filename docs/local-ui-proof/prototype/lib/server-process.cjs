// 启动同一个本机原型服务并等待就绪行；Web 验证与桌面封装共用，避免重复握手逻辑。
const { spawn } = require('node:child_process');

function startPrototypeServer({ serverPath, workspace, nodePath, cwd, env, onStderr, timeoutMs = 30000 }) {
  return new Promise((resolve, reject) => {
    const args = [serverPath, '--port', '0'];
    if (workspace) args.push('--workspace', workspace);
    const child = spawn(nodePath || process.env.PROTOTYPE_NODE || 'node', args, {
      cwd,
      env: env ? { ...process.env, ...env } : process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let output = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill();
      reject(new Error('本地原型服务启动超时。'));
    }, timeoutMs);
    child.stdout.on('data', (chunk) => {
      output += chunk.toString('utf8');
      const match = output.match(/^PROTOTYPE_READY (\S+)$/m);
      if (match && !settled) {
        settled = true;
        clearTimeout(timer);
        resolve({ child, origin: match[1] });
      }
    });
    child.stderr.on('data', (chunk) => {
      if (onStderr) onStderr(chunk.toString('utf8'));
    });
    child.on('error', (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(error);
    });
    child.on('exit', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`本地原型服务提前退出（${code}）。`));
    });
  });
}

module.exports = { startPrototypeServer };
