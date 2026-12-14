export class CdpCommandError extends Error {
  constructor(method, code, message) {
    super(`CDP ${method} 失败 (${code ?? 'unknown'}): ${message || '未知错误'}`);
    this.name = 'CdpCommandError';
    this.method = method;
    this.code = code ?? null;
    this.cdpMessage = message || '未知错误';
  }
}

export function settleCdpResponse(response, command) {
  clearTimeout(command.timer);
  if (response.error) {
    command.reject(new CdpCommandError(command.method, response.error.code, response.error.message));
  } else {
    command.resolve(response);
  }
}

// These functions are serialized into Runtime.evaluate. Keep them self-contained.
export function prepareClick(document, window, selector, token) {
  const el = document.querySelector(selector);
  if (!el) return { error: '未找到元素', code: 'ELEMENT_NOT_FOUND' };
  el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
  const rect = el.getBoundingClientRect();
  const x = rect.left + rect.width / 2;
  const y = rect.top + rect.height / 2;
  const style = window.getComputedStyle(el);
  if (rect.width <= 0 || rect.height <= 0 || !Number.isFinite(x) || !Number.isFinite(y) ||
      x < 0 || y < 0 || x >= window.innerWidth || y >= window.innerHeight ||
      style.display === 'none' || style.visibility === 'hidden' || style.pointerEvents === 'none') {
    return { error: '元素不在可点击视口内', code: 'ELEMENT_NOT_VISIBLE' };
  }
  const hit = document.elementFromPoint(x, y);
  if (!hit || (hit !== el && !el.contains(hit))) {
    return { error: '元素中心被其他元素遮挡', code: 'ELEMENT_OBSCURED' };
  }

  const events = [];
  const types = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'];
  const listener = (event) => {
    if (event.target === el || el.contains(event.target)) {
      events.push({ type: event.type, isTrusted: event.isTrusted });
    }
  };
  for (const type of types) document.addEventListener(type, listener, true);
  window.__webAccessClickObservation ??= Object.create(null);
  const entry = {
    events,
    cleanup: () => {
      for (const type of types) document.removeEventListener(type, listener, true);
      window.clearTimeout(entry.expiry);
    },
  };
  entry.expiry = window.setTimeout(() => {
    entry.cleanup();
    delete window.__webAccessClickObservation[token];
    if (Object.keys(window.__webAccessClickObservation).length === 0) {
      delete window.__webAccessClickObservation;
    }
  }, 5000);
  window.__webAccessClickObservation[token] = entry;
  return { x, y, tag: el.tagName, text: (el.textContent || '').slice(0, 100) };
}

export function finishClickObservation(window, token) {
  const entries = window.__webAccessClickObservation;
  const entry = entries?.[token];
  if (!entry) return { observed: null, trusted: null, events: [] };
  entry.cleanup();
  delete entries[token];
  if (Object.keys(entries).length === 0) delete window.__webAccessClickObservation;
  return {
    observed: entry.events.some((event) => event.type === 'click'),
    trusted: entry.events.some((event) => event.type === 'click' && event.isTrusted),
    events: entry.events,
  };
}

export function summarizeClick(observation, pressed, released) {
  const observed = typeof observation?.observed === 'boolean' ? observation.observed : null;
  const clicked = observed === true && observation.trusted === true;
  return {
    clicked, sent: pressed && released, observed,
    trusted: observation?.trusted ?? null,
    events: observation?.events || [],
    code: clicked ? null : (observed === null ? 'CLICK_OBSERVATION_UNAVAILABLE' :
      observed ? 'CLICK_EVENT_UNTRUSTED' : 'CLICK_EVENT_NOT_OBSERVED'),
    status: clicked ? 200 : (observed === null ? 202 : 409),
  };
}

export function mouseClickSequence(x, y) {
  return [
    { type: 'mouseMoved', x, y, button: 'none' },
    { type: 'mousePressed', x, y, button: 'left', clickCount: 1 },
    { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 },
  ];
}
