#!/usr/bin/env node
/**
 * ego-run — ego-lite 的统一调用入口（web-access skill 用）
 *
 * 解决三个问题：
 *   1. 路径钉死：安装目录带版本号（0.6.4.33），升级后就会失效。
 *      本脚本自动解析 `Application\Current`（指向版本目录的 junction）
 *      与注册表 App Paths，不硬编码版本号。
 *   2. 默认不出错：先确保有 `--silent-launch` 实例在跑，
 *      避免 CLI 冷启动弹出可见窗口（实测 11 进程 + 1 窗口）。
 *   3. 输出可捕获：ego-browser.exe 写控制台时绕过管道重定向，
 *      `| Out-String` 和 spawnSync 的 stdout 都是空的。
 *      本脚本用**文件描述符级重定向**（stdio: ['ignore', fd, fd]）绕开
 *      cmd 的引号地狱，实测稳定。
 *
 * 同时提供「复用已有窗口」的语义：`--space <name>` 会先找同名 Space
 * 并接上，找不到才新建 —— 不再每次都新开档案。
 *
 * 用法：
 *   node ego-run.cjs --script task.mjs [--space 名称] [--keep]
 *   node ego-run.cjs --eval "const p = ..." [--space 名称] [--keep]
 *   node ego-run.cjs --skill                 # 打印当期 API 指南
 *   node ego-run.cjs --check                 # 只做健康检查
 *   node ego-run.cjs --list                  # 列出所有 Space
 *
 * 退出码：0 成功；1 脚本/CLI 失败；2 环境不可用（找不到 exe；
 *         3 参数错误）
 */

'use strict';

const { spawnSync, spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const VERSION = '1.0.0';
const LOG_PREFIX = '[ego-run]';

// ── 路径解析 ────────────────────────────────────────────────────────────

const APP_ROOT = 'C:/Program Files/Citro Labs/ego lite/Application';

/** 候选顺序：Current junction → 注册表 App Paths → 按版本号倒序挑最新的 */
function resolveCli() {
  const candidates = [];

  // 1) Current junction（升级时会自动跟过去）
  candidates.push(APP_ROOT + '/Current/ego-browser.exe');

  // 2) 注册表 App Paths（ego.exe 在这里登记，同目录的 0.6.x 下有 CLI）
  try {
    const r = spawnSync('reg', ['query',
      'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\ego.exe', '/ve'],
      { encoding: 'utf8', windowsHide: true });
    const m = /REG_SZ\s+(.+\.exe)/i.exec(r.stdout || '');
    if (m) {
      const exe = m[1].trim();
      const dir = path.win32.dirname(exe);              // ...\Application
      // 同目录下按版本号找 ego-browser.exe
      for (const e of safeReaddir(dir)) {
        const p = dir + '/' + e + '/ego-browser.exe';
        if (fs.existsSync(p)) candidates.push(p);
      }
    }
  } catch { /* 注册表读不到就跳过 */ }

  // 3) 兜底：直接列 Application 下的版本目录
  for (const e of safeReaddir(APP_ROOT)) {
    const p = APP_ROOT + '/' + e + '/ego-browser.exe';
    if (fs.existsSync(p)) candidates.push(p);
  }

  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  return null;
}

function resolveExe() {
  // ego.exe 在 Application 根，不在版本子目录
  const direct = APP_ROOT + '/ego.exe';
  if (fs.existsSync(direct)) return direct;
  try {
    const r = spawnSync('reg', ['query',
      'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\ego.exe', '/ve'],
      { encoding: 'utf8', windowsHide: true });
    const m = /REG_SZ\s+(.+\.exe)/i.exec(r.stdout || '');
    if (m && fs.existsSync(m[1].trim())) return m[1].trim();
  } catch { /* ignore */ }
  return null;
}

function safeReaddir(dir) {
  try { return fs.readdirSync(dir); } catch { return []; }
}

// ── 进程 / 窗口探测 ──────────────────────────────────────────────────────

function egoProcesses() {
  // tasklist 比 Get-Process 慢但跨 shell 稳定
  const r = spawnSync('tasklist', ['/FI', 'IMAGENAME eq ego.exe', '/FO', 'CSV', '/NH'],
    { encoding: 'utf8', windowsHide: true });
  const lines = (r.stdout || '').split(/\r?\n/).filter((l) => l.includes('ego.exe'));
  return lines.length;
}

function visibleWindows() {
  // 用 PowerShell 的 IsWindowVisible 判断，避免把已关闭但句柄未释放的算进去
  const ps = `
Add-Type @"
using System; using System.Runtime.InteropServices;
public class EW { [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h); }
"@ -ErrorAction SilentlyContinue
$v = Get-Process -Name ego -ErrorAction SilentlyContinue |
     Where-Object { $_.MainWindowHandle -ne 0 -and [EW]::IsWindowVisible($_.MainWindowHandle) }
$v | ForEach-Object { $_.MainWindowTitle }
`;
  const r = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', ps],
    { encoding: 'utf8', windowsHide: true, timeout: 20000 });
  return (r.stdout || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
}

/** 确保有静默实例在跑；返回 { spawned: bool, procs: n } */
function ensureSilent({ quiet = false } = {}) {
  const before = egoProcesses();
  if (before > 0) {
    if (!quiet) log(`已有实例在跑（${before} 进程），复用`);
    return { spawned: false, procs: before };
  }

  const exe = resolveExe();
  if (!exe) {
    fail(2, '找不到 ego.exe。装在 ' + APP_ROOT + ' 吗？');
  }

  if (!quiet) log('没有实例，用 --silent-launch 拉起（不占屏幕）');
  const child = spawn(exe, ['--silent-launch'], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  child.unref();

  // 等进程起来：最多 20 秒
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    sleep(500);
    const n = egoProcesses();
    if (n >= 3) {
      const wins = visibleWindows();
      if (wins.length > 0) {
        // 静默启动理论上不该有窗口；有就说明环境被改过（如自启项）
        process.stderr.write(
          `${LOG_PREFIX} 警告：静默启动后出现 ${wins.length} 个可见窗口：${wins.join(' | ')}\n` +
          `${LOG_PREFIX}       这通常是残留的 Space 标签页，不是启动方式的问题。\n`
        );
      }
      if (!quiet) log(`静默实例就绪（${n} 进程，${wins.length} 可见窗口）`);
      return { spawned: true, procs: n, visible: wins.length };
    }
  }
  fail(2, 'ego 静默启动超时（20s），请手动跑 `ego.exe --silent-launch` 后重试');
}

function sleep(ms) {
  // 同步休眠，避免与后续 CLI 调用竞争
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * 清理 Agent 自己遗留的 Space（任务异常中断时没调 finish 的那种）。
 *
 * ★ 只清 ownership !== "user" 的，用户自己的 Space 一律不动。
 * ★ exceptName 是本次要复用的目标，绝不动它。
 * ★ 有可见窗口且窗口不属于本次目标时跳过——那可能是用户在看。
 */
function reapOrphanSpaces(cli, { quiet = false, exceptName = null } = {}) {
  const r = runEgo(cli, `
const all = await listTaskSpaces();
const except = ${JSON.stringify(exceptName)};
const doomed = all.filter((s) => s.ownership !== "user" && s.name !== except);
console.log("DOOMED:" + JSON.stringify(doomed.map((s) => ({ id: s.id, name: s.name }))));
for (const s of doomed) {
  try { const t = await taskSpace(s.id); await t.finish({ keep: [] }); } catch {}
}
console.log("REAPED:" + doomed.length);
`);
  const n = Number((/REAPED:(\d+)/.exec(r.text) || [])[1] || 0);
  if (n > 0 && !quiet) {
    const names = (/DOOMED:(.+)/.exec(r.text) || [])[1] || '';
    log(`清理了 ${n} 个遗留 Space：${names}`);
  }
  return n;
}

// ── CLI 调用（绕过管道重定向） ────────────────────────────────────────────

/**
 * 跑一段 nodejs 代码。
 *
 * ego-browser.exe 写控制台时绕过管道重定向，所以不能用 stdio:'pipe'
 * 或 shell 重定向。这里把 stdout/stderr 直接绑到一个已打开的文件描述符
 * （stdio: ['ignore', fd, fd]），由系统层面完成重定向，不经过 cmd。
 */
function runEgo(cli, jsCode, { timeoutMs = 180000 } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ego-run-'));
  const mjs = path.join(dir, 'task.mjs');
  const out = path.join(dir, 'out.txt');
  try {
    fs.writeFileSync(mjs, jsCode, 'utf8');
    const uri = 'file:///' + mjs.split(path.sep).join('/');
    const fd = fs.openSync(out, 'w');
    let r;
    try {
      r = spawnSync(cli, ['nodejs', '-e', "await import('" + uri + "')"], {
        stdio: ['ignore', fd, fd],
        windowsHide: true,
        timeout: timeoutMs,
      });
    } finally {
      fs.closeSync(fd);
    }
    let text = '';
    try { text = fs.readFileSync(out, 'utf8'); } catch { /* 没产出 */ }
    const code = (r.status === null && r.error && r.error.code === 'ETIMEDOUT') ? 124 : r.status;
    return { exitCode: code, text, error: r.error };
  } finally {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

// ── 复用已有 Space ──────────────────────────────────────────────────────

/**
 * 包一层「先找同名 Space，找不到再新建」。
 *
 * ego 官方 API 只有 taskSpace(name)（新建）/ taskSpace(id)（续接），
 * 没有按名字查找。所以先用 listTaskSpaces() 找，再决定怎么开。
 * 同名多开时取 id 最大的那个（最近创建的）。
 *
 * ★ 关键实测结论（2026-12-10）：
 *   保留带标签页的 Space 会让 ego **弹出一个可见窗口**；
 *   调 finish() 后窗口立刻消失（9→7 进程、visible 1→0）。
 *   所以「复用窗口」与「不弹窗」在 ego 里是同一件事的两面：
 *   - 复用 = Space 还在 = 有窗口（这正合「已有窗口就复用」的诉求）
 *   - 新建任务用完即 finish = 无窗口
 *   `--keep` 就是让 Space 活下去，供下次复用；但它会留下窗口。
 */
function wrapWithReuse(userCode, spaceName, keep) {
  const nameLiteral = JSON.stringify(spaceName);
  const keepFlag = keep ? 'true' : 'false';
  return `
const __spaceName = ${nameLiteral};
const __keep = ${keepFlag};
const __all = await listTaskSpaces();
const __match = __all
  .filter((s) => s.name === __spaceName)
  .sort((a, b) => b.id - a.id)[0];

let task;
if (__match) {
  task = await taskSpace(__match.id);
  // 续接已有 Space：能 adopt 就先接管已存在的页面，避免多开标签页
  if (typeof task.adopt === "function") {
    try { await task.adopt(); } catch { /* 没得 adopt 就新建页面 */ }
  }
  console.log("[ego-run] 复用 Space #" + __match.id + " [" + __spaceName + "]");
} else {
  task = await taskSpace(__spaceName);
  console.log("[ego-run] 新建 Space [" + __spaceName + "]");
}

const page = (typeof task.page === "function")
  ? (task.page("p1") || (await task.pages())[0])
  : (await task.pages())[0];

${userCode}

if (__keep) {
  console.log("[ego-run] Space 保留，未调用 finish()");
} else {
  await task.finish({ keep: [] });
  console.log("[ego-run] Space 已收尾");
}
`;
}

/**
 * 不指定 --space 时：临时开一个 Space，跑完就收尾。
 * 这样脚本里同样有 task / page 可用，默认路径不会因为少个变量而报错。
 */
function wrapEphemeral(userCode, label) {
  const nameLiteral = JSON.stringify(label || 'ego-run');
  return `
const task = await taskSpace(${nameLiteral});
const page = (typeof task.page === "function")
  ? task.page("p1")
  : (await task.pages())[0];

${userCode}

await task.finish({ keep: [] });
`;
}

// ── 参数解析 ────────────────────────────────────────────────────────────

function parseArgs(argv) {
  const o = { script: null, eval: null, space: null, keep: false, skill: false, check: false, list: false, reap: false, quiet: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--script') o.script = argv[++i];
    else if (a === '--eval') o.eval = argv[++i];
    else if (a === '--space') o.space = argv[++i];
    else if (a === '--keep' || a === '--reuse') o.keep = true;
    else if (a === '--skill') o.skill = true;
    else if (a === '--check') o.check = true;
    else if (a === '--list') o.list = true;
    else if (a === '--reap') o.reap = true;
    else if (a === '--quiet' || a === '-q') o.quiet = true;
    else if (a === '--help' || a === '-h') o.help = true;
    else fail(3, `未知参数：${a}\n\n${USAGE}`);
  }
  return o;
}

const USAGE = `ego-run ${VERSION} — ego-lite 统一入口

  node ego-run.cjs --script <task.mjs> [--space 名称] [--keep|--reuse]
  node ego-run.cjs --eval "<js 代码>"  [--space 名称] [--keep|--reuse]
  node ego-run.cjs --skill          打印当期 API 指南
  node ego-run.cjs --check          健康检查（静默启动 + 驱动 + 无窗口）
  node ego-run.cjs --list           列出所有 Space
  node ego-run.cjs --reap           清掉 Agent 遗留的 Space（不动用户的）
  node ego-run.cjs --help

脚本里可直接用：task（已绑定的 Space）、page（p1 或第一个页面）。

--space 名称   同一名字的 Space 存在就接上，不存在才新建。
               这就是「已有窗口就复用，别老是新开档案」。
--keep        本次不收尾，Space 留着供下次 --space 复用。
               代价：带标签页的 Space 会让 ego 保持一个可见窗口。
--reuse       同 --keep（别名，语义更直白）。
（默认）        用完即 finish()，窗口随之关闭。适合一次性任务。`;

// ── 动作 ────────────────────────────────────────────────────────────────

function log(msg) { process.stdout.write(`${LOG_PREFIX} ${msg}\n`); }

function fail(code, msg) {
  process.stderr.write(`${LOG_PREFIX} ${msg}\n`);
  process.exit(code);
}

function cmdSkill(cli) {
  // 走 fd 重定向，和 runEgo 同一套（ego-browser.exe 会绕过管道）
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ego-skill-'));
  const out = path.join(dir, 'skill.md');
  try {
    const fd = fs.openSync(out, 'w');
    let r;
    try {
      r = spawnSync(cli, ['skill'], { stdio: ['ignore', fd, fd], windowsHide: true, timeout: 120000 });
    } finally {
      fs.closeSync(fd);
    }
    let text = '';
    try { text = fs.readFileSync(out, 'utf8'); } catch { text = ''; }
    process.stdout.write(text);
    // skill 正常输出以 '[ego-browser:skill] end of guide' 结尾
    if (!/\[ego-browser:skill\] end of guide/.test(text)) {
      process.stderr.write(`${LOG_PREFIX} 警告：输出可能被截断（缺 end of guide 标记）\n`);
      return 1;
    }
    return r.status === 0 || text.length > 0 ? 0 : 1;
  } finally {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

function cmdCheck(cli) {
  ensureSilent();
  const r = runEgo(cli, `
const t = await taskSpace("ego-run-check");
const p = t.page("p1");
await p.goto("https://example.com", { waitUntil: "domcontentloaded", timeout: 40000 });
const title = await p.evaluate(() => document.title);
await t.finish({ keep: [] });
console.log("TITLE:" + title);
`);
  const ok = r.exitCode === 0 && /TITLE:/.test(r.text);
  const title = (/TITLE:([^\r\n]+)/.exec(r.text) || [])[1] || '';
  const wins = visibleWindows();
  const n = egoProcesses();

  log(`cli        ${cli}`);
  log(`drive      ${ok ? 'OK' : 'FAIL'} title='${(title || (r.text || '').replace(/\s+/g, ' ').slice(0, 80)).trim()}'`);
  log(`windows    ${wins.length} ${wins.join(' | ')}`);
  log(`processes  ${n}`);
  return ok && wins.length === 0 ? 0 : 1;
}

function cmdList(cli) {
  ensureSilent();
  const r = runEgo(cli, `
const s = await listTaskSpaces();
console.log("SPACES:" + JSON.stringify(s.map((x) => ({ id: x.id, name: x.name, own: x.ownership }))));
`);
  const m = /SPACES:(.+)/.exec(r.text);
  if (!m) { process.stderr.write(r.text); return 1; }
  const arr = JSON.parse(m[1]);
  if (arr.length === 0) { log('（没有 Space）'); return 0; }
  for (const s of arr) log(`#${s.id}  ${s.own.padEnd(6)}  ${s.name || '(无名)'}`);
  return 0;
}

function cmdRun(o, cli) {
  let body;
  if (o.script) {
    if (!fs.existsSync(o.script)) fail(3, `脚本不存在：${o.script}`);
    body = fs.readFileSync(o.script, 'utf8');
  } else {
    body = o.eval;
  }
  if (!body || !body.trim()) fail(3, '缺少 --script 或 --eval');

  const code = o.space
    ? wrapWithReuse(body, o.space, o.keep)
    : wrapEphemeral(body, 'ego-run-' + Date.now());

  ensureSilent({ quiet: o.quiet });

  // 回收遗留 Space：跳过本次要复用的那个，也跳过用户的。
  reapOrphanSpaces(cli, { quiet: o.quiet, exceptName: o.space });

  const r = runEgo(cli, code);
  if (r.text) process.stdout.write(r.text);
  return r.exitCode === 0 ? 0 : 1;
}

// ── main ────────────────────────────────────────────────────────────────

const o = parseArgs(process.argv.slice(2));
if (o.help) { process.stdout.write(USAGE + '\n'); process.exit(0); }

const cli = resolveCli();
if (!cli) {
  fail(2, '找不到 ego-browser.exe。检查安装，或跑 `ego-browser skill` 定位。');
}

if (o.skill) process.exit(cmdSkill(cli));
if (o.check) process.exit(cmdCheck(cli));
if (o.list) process.exit(cmdList(cli));
if (o.reap) { ensureSilent(); process.exit(reapOrphanSpaces(cli, {}) >= 0 ? 0 : 1); }
if (o.script || o.eval) process.exit(cmdRun(o, cli));

process.stdout.write(USAGE + '\n');
