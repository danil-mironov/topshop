// TopShop in the background on this Mac, for the phone: macOS (launchd) starts it when you log
// in and again whenever it stops, without a terminal window. While it runs, the Mac on the
// charger does not fall asleep by itself (see stayAwake in server.js). What it prints goes to
// data/topshop.log.
//
//   npm run background        start it, or restart it after an update
//   npm run background:stop   stop it, and do not start it at login any more

import { spawnSync } from 'node:child_process';
import { mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const LABEL = 'local.topshop';
const ROOT = fileURLToPath(new URL('../', import.meta.url));
const LOG = join(ROOT, 'data', 'topshop.log');
const PLIST = join(homedir(), 'Library', 'LaunchAgents', `${LABEL}.plist`);
const APP = 'http://127.0.0.1:3030/';

const xml = (s) => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

// What launchd runs: the app for the phone (npm run lan) from this folder, again if it stops.
export function plist({ node, root, log }) {
  const string = (s) => `<string>${xml(s)}</string>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>${string(LABEL)}
  <key>ProgramArguments</key>
  <array>${string(node)}${string(join(root, 'server.js'))}${string('--lan')}</array>
  <key>WorkingDirectory</key>${string(root)}
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key>${string(log)}
  <key>StandardErrorPath</key>${string(log)}
</dict>
</plist>
`;
}

// The node that runs this, by a path that stays when Homebrew updates it: the versioned folder
// it really lives in goes away then.
export function stableNode(execPath = process.execPath, links = ['/opt/homebrew/bin/node', '/usr/local/bin/node']) {
  const real = realpathSync(execPath);
  for (const link of links) {
    try {
      if (realpathSync(link) === real) return link;
    } catch {
      // not installed there
    }
  }
  return execPath;
}

const domain = () => `gui/${process.getuid()}`;
const service = () => `${domain()}/${LABEL}`;
const launchctl = (...args) => spawnSync('/bin/launchctl', args, { encoding: 'utf8' });
const loaded = () => launchctl('print', service()).status === 0;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// something answers on the app's port
async function answers() {
  try {
    const res = await fetch(APP, { signal: AbortSignal.timeout(1000) });
    await res.body?.cancel();
    return true;
  } catch {
    return false;
  }
}

async function waitFor(check, ms) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(250)) if (await check()) return true;
  return false;
}

async function stopService() {
  if (!loaded()) return;
  launchctl('bootout', service());
  await waitFor(async () => !(await answers()), 5000);
}

async function start() {
  await stopService(); // after an update: start it again
  if (await answers()) fail('TopShop уже запущен в терминале. Остановите его там (Ctrl-C) и запустите npm run background снова.');
  mkdirSync(dirname(LOG), { recursive: true });
  mkdirSync(dirname(PLIST), { recursive: true });
  writeFileSync(PLIST, plist({ node: stableNode(), root: ROOT, log: LOG }));
  launchctl('enable', service());
  let boot = launchctl('bootstrap', domain(), PLIST);
  for (let tries = 1; boot.status !== 0 && tries < 4; tries++) {
    await sleep(1000); // launchd may still be letting the old one go
    boot = launchctl('bootstrap', domain(), PLIST);
  }
  if (boot.status !== 0) fail(`macOS не запустил TopShop: ${boot.stderr.trim()}`);
  if (!(await waitFor(answers, 15000))) fail(`TopShop не запустился. Что случилось — в журнале ${LOG}`);
  console.log(`TopShop работает в фоне: http://localhost:3030
Он запускается сам при входе в систему и снова, если остановится. Терминал не нужен.
Пока Mac на зарядке, он сам не уснёт. С закрытой крышкой уснёт.
Ссылка и QR-код для телефона — в настройках TopShop.
Журнал: data/topshop.log. Остановить: npm run background:stop`);
}

async function stop() {
  const was = loaded();
  await stopService();
  rmSync(PLIST, { force: true });
  console.log(was ? 'TopShop остановлен и сам больше не запускается. Запустить вручную: npm run lan' : 'TopShop в фоне и так не работал.');
}

function fail(message) {
  console.error(message);
  process.exit(1);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.platform !== 'darwin') fail('Фоновый запуск сделан для macOS. На других системах запустите npm run lan.');
  const command = { start, stop }[process.argv[2]];
  if (!command) fail('Как запускать: npm run background или npm run background:stop');
  await command();
}
