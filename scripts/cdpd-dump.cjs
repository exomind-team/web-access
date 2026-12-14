// Single-connection CDP daemon: keeps one browser WebSocket open and serves a local HTTP API.
// Why: Edge allows only ONE browser-level WS connection, and the stock web-access proxy owns it.
// So we run our own richer proxy on port 3457 and use the stock one only as the WS owner.
//
// Endpoints:
//   GET  /targets                      -> page targets
//   GET  /new?url=...                  -> create tab, attach, return {targetId, sessionId}
//   GET  /close?target=...             -> close tab
//   GET  /attach?target=...            -> attach to existing target
//   GET  /info?target=...              -> {url,title,readyState}
//   POST /eval?target=...  body=JS     -> {value}   (awaitPromise, returnByValue)
//   GET  /nav?target=...&url=...       -> navigate + wait load
//   GET  /shot?target=...&file=...     -> screenshot page
//   POST /cmd?target=...  body={method,params} -> raw CDP result
//
// Env: CDP_WS (browser websocket url), PORT (default 3457)

const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

const PORT = parseInt(process.env.PORT || '3457', 10);
const CDP_WS = process.env.CDP_WS || 'ws://127.0.0.1:32702/devtools/browser/b1336e21-ad7d-4d89-ae0a-425c745fc943';
const LOG = 'E:\\tmp\\cdpd.log';

function log(...a) {
  const line = '[' + new Date().toISOString() + '] ' + a.map(x => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ');
  fs.appendFileSync(LOG, line + '\n');
}

class CDPConn {
  constructor() {
    this.ws = null;
    this.id = 0;
    this.pending = new Map();
    this.sessions = new Map(); // targetId -> sessionId
    this.eventHandlers = new Map();
  }

  connect() {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(CDP_WS);
      this.ws = ws;
      ws.onopen = () => { log('ws open'); resolve(); };
      ws.onerror = (e) => reject(new Error('ws: ' + (e.message || e.type)));
      ws.onclose = () => { log('ws closed'); this.ws = null; };
      ws.onmessage = (ev) => {
        let msg;
        try { msg = JSON.parse(typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data).toString('utf8')); } catch { return; }
        if (msg.id && this.pending.has(msg.id)) {
          const p = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          clearTimeout(p.timer);
          if (msg.error) p.reject(new Error(msg.error.message));
          else p.resolve(msg.result);
          return;
        }
        if (msg.method == 'Target.attachedToTarget') {
          this.sessions.set(msg.params.targetInfo.targetId, msg.params.sessionId);
        }
        const hs = this.eventHandlers.get(msg.method);
        if (hs) for (const h of hs) { try { h(msg.params, msg.sessionId); } catch (e) { log('handler err', e.message); } }
      };
    });
  }

  send(method, params, sessionId, timeoutMs = 120000) {
    if (!this.ws) return Promise.reject(new Error('no ws'));
    const id = ++this.id;
    const m = { id, method, params: params || {} };
    if (sessionId) m.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error('cdp timeout: ' + method)); }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.ws.send(JSON.stringify(m));
    });
  }
}

const cdp = new CDPConn();

async function ensureSession(targetId) {
  if (cdp.sessions.has(targetId)) return cdp.sessions.get(targetId);
  const r = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  cdp.sessions.set(targetId, r.sessionId);
  await cdp.send('Page.enable', {}, r.sessionId);
  await cdp.send('Runtime.enable', {}, r.sessionId);
  return r.sessionId;
}

function readBody(req) {
  return new Promise((resolve) => {
    let d = '';
    req.setEncoding('utf8');
    req.on('data', (c) => (d += c));
    req.on('end', () => resolve(d));
  });
}

function json(res, obj, code = 200) {
  res.statusCode = code;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(obj));
}

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1:' + PORT);
  const q = Object.fromEntries(u.searchParams);
  try {
    if (u.pathname === '/health') return json(res, { ok: true, ws: !!cdp.ws });
    if (u.pathname === '/targets') {
      const r = await cdp.send('Target.getTargets');
      return json(res, r.targetInfos.filter((t) => t.type === 'page').map((t) => ({ targetId: t.targetId, title: t.title, url: t.url })));
    }
    if (u.pathname === '/new') {
      const r = await cdp.send('Target.createTarget', { url: q.url || 'about:blank' });
      const sid = await ensureSession(r.targetId);
      return json(res, { targetId: r.targetId, sessionId: sid });
    }
    if (u.pathname === '/close') {
      const sid = cdp.sessions.get(q.target);
      if (sid) { try { await cdp.send('Target.closeTarget', { targetId: q.target }); } catch {} cdp.sessions.delete(q.target); }
      else { try { await cdp.send('Target.closeTarget', { targetId: q.target }); } catch {} }
      return json(res, { closed: true });
    }
    if (u.pathname === '/attach') {
      const sid = await ensureSession(q.target);
      return json(res, { sessionId: sid });
    }
    if (u.pathname === '/info') {
      const sid = await ensureSession(q.target);
      const r = await cdp.send('Runtime.evaluate', { expression: 'JSON.stringify({url:location.href,title:document.title,ready:document.readyState,vis:document.visibilityState,html:document.documentElement.outerHTML.length})', returnByValue: true }, sid);
      return json(res, JSON.parse(r.result.value));
    }
    if (u.pathname === '/eval' && req.method === 'POST') {
      const sid = await ensureSession(q.target);
      const expr = await readBody(req);
      const to = parseInt(q.timeout || '120000', 10);
      const r = await cdp.send('Runtime.evaluate', {
        expression: expr, returnByValue: true,
        awaitPromise: q.await !== '0', userGesture: true,
        allowUnsafeEvalBlockedByCSP: true,
      }, sid, to);
      if (r.exceptionDetails) return json(res, { error: r.exceptionDetails.exception && (r.exceptionDetails.exception.description || r.exceptionDetails.exception.value) || r.exceptionDetails.text }, 400);
      return json(res, { value: r.result.value, type: r.result.type });
    }
    if (u.pathname === '/nav') {
      const sid = await ensureSession(q.target);
      let loaded = false;
      const h = () => { loaded = true; };
      if (!cdp.eventHandlers.has('Page.loadEventFired')) cdp.eventHandlers.set('Page.loadEventFired', []);
      cdp.eventHandlers.get('Page.loadEventFired').push(h);
      try {
        const r = await cdp.send('Page.navigate', { url: q.url }, sid);
        const t0 = Date.now();
        while (Date.now() - t0 < (parseInt(q.timeout || '45000', 10))) {
          if (loaded) break;
          await new Promise((x) => setTimeout(x, 150));
        }
        for (let i = 0; i < 80; i++) {
          const st = await cdp.send('Runtime.evaluate', { expression: 'document.readyState', returnByValue: true }, sid).catch(() => null);
          if (st && st.result.value === 'complete') break;
          await new Promise((x) => setTimeout(x, 200));
        }
        return json(res, { ok: true, frameId: r.frameId });
      } finally {
        const list = cdp.eventHandlers.get('Page.loadEventFired') || [];
        const i = list.indexOf(h); if (i >= 0) list.splice(i, 1);
      }
    }
    if (u.pathname === '/shot') {
      const sid = await ensureSession(q.target);
      const r = await cdp.send('Page.captureScreenshot', { format: q.format || 'png', captureBeyondViewport: q.full === '1' }, sid);
      const file = q.file;
      fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
      return json(res, { file, bytes: fs.statSync(file).size });
    }
    if (u.pathname === '/cmd' && req.method === 'POST') {
      const body = JSON.parse(await readBody(req));
      const sid = q.target ? await ensureSession(q.target) : undefined;
      const r = await cdp.send(body.method, body.params, sid, parseInt(q.timeout || '120000', 10));
      return json(res, { result: r });
    }
    return json(res, { error: 'unknown path ' + u.pathname }, 404);
  } catch (e) {
    log('ERR', u.pathname, e.message);
    return json(res, { error: e.message }, 500);
  }
});

cdp.connect().then(() => {
  server.listen(PORT, '127.0.0.1', () => log('daemon listening on ' + PORT));
}).catch((e) => { log('connect failed', e.message); process.exit(1); });
