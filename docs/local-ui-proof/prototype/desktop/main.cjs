// 一次性桌面封装候选：只负责启动同一本机原型服务并承载同一审阅页面，不解析文档、不实现写入。
const { app, BrowserWindow, Menu } = require('electron');
const path = require('node:path');
const { startPrototypeServer } = require('../lib/server-process.cjs');

const SERVER_PATH = path.join(__dirname, '..', 'web-server.mjs');
let serverProcess = null;

function stopServer() {
  if (!serverProcess || serverProcess.killed) return;
  serverProcess.kill();
  serverProcess = null;
}

async function startServer() {
  const { child, origin } = await startPrototypeServer({
    serverPath: SERVER_PATH,
    workspace: process.env.PROTOTYPE_WORKSPACE,
    onStderr: (text) => process.stderr.write(`[local-ui-server] ${text}`),
  });
  serverProcess = child;
  return origin;
}

app.whenReady().then(async () => {
  Menu.setApplicationMenu(null);
  const origin = await startServer();
  const window = new BrowserWindow({
    width: 1280,
    height: 960,
    minWidth: 960,
    minHeight: 640,
    show: false,
    title: '导入审阅原型（一次性）',
    backgroundColor: '#f4f6f8',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  window.once('ready-to-show', () => window.show());
  await window.loadURL(origin);
}).catch((error) => {
  console.error(error);
  stopServer();
  app.exit(1);
});

app.on('window-all-closed', () => {
  stopServer();
  app.quit();
});
app.on('before-quit', stopServer);
app.on('will-quit', stopServer);
process.on('exit', stopServer);
