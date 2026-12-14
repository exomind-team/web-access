export class InputValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'InputValidationError';
  }
}

function exactFields(value, allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).some(key => !allowed.includes(key))) {
    throw new InputValidationError('请求字段无效');
  }
}

function parseJson(body) {
  try { return JSON.parse(body); } catch { throw new InputValidationError('POST body 必须是 JSON 对象'); }
}

export function requireTarget(target) {
  if (typeof target !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(target)) {
    throw new InputValidationError('需要有效的现有 target ID');
  }
  return target;
}

export function parseKeyRequest(body) {
  const value = parseJson(body);
  exactFields(value, ['key', 'shift']);
  if (!['Tab', 'Enter', 'Space', 'Escape'].includes(value.key) ||
      (value.shift !== undefined && typeof value.shift !== 'boolean') ||
      (value.shift === true && value.key !== 'Tab')) {
    throw new InputValidationError('仅支持 Tab、Shift+Tab、Enter、Space、Escape');
  }
  return { key: value.key, shift: value.shift === true };
}

export function keyEventSequence({ key, shift = false }) {
  const definitions = {
    Tab: { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 },
    Enter: { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, text: '\r', unmodifiedText: '\r' },
    Space: { key: ' ', code: 'Space', windowsVirtualKeyCode: 32, nativeVirtualKeyCode: 32, text: ' ', unmodifiedText: ' ' },
    Escape: { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 },
  };
  const input = definitions[key];
  if (!input || (shift && key !== 'Tab')) throw new InputValidationError('不支持的按键');
  const modifier = shift ? 8 : 0;
  const sequence = [];
  if (shift) sequence.push({ type: 'keyDown', key: 'Shift', code: 'ShiftLeft', windowsVirtualKeyCode: 16, nativeVirtualKeyCode: 16, location: 1, modifiers: 8 });
  sequence.push({ type: 'keyDown', ...input, modifiers: modifier });
  const { text, unmodifiedText, ...release } = input;
  sequence.push({ type: 'keyUp', ...release, modifiers: modifier });
  if (shift) sequence.push({ type: 'keyUp', key: 'Shift', code: 'ShiftLeft', windowsVirtualKeyCode: 16, nativeVirtualKeyCode: 16, location: 1, modifiers: 0 });
  return sequence;
}

export async function dispatchKeySequence(send, request) {
  const pressed = [];
  try {
    for (const params of keyEventSequence(request)) {
      await send('Input.dispatchKeyEvent', params);
      if (params.type === 'keyDown') pressed.push(params);
      else pressed.splice(pressed.findLastIndex(item => item.code === params.code), 1);
    }
  } catch (error) {
    for (const item of pressed.reverse()) {
      try {
        await send('Input.dispatchKeyEvent', {
          type: 'keyUp', key: item.key, code: item.code,
          windowsVirtualKeyCode: item.windowsVirtualKeyCode,
          nativeVirtualKeyCode: item.nativeVirtualKeyCode,
          modifiers: 0,
        });
      } catch { /* Original CDP error takes precedence; release is best effort. */ }
    }
    throw error;
  }
}

export function parseHoverSelector(body) {
  if (typeof body !== 'string' || body.length < 1 || body.length > 512 || /[\x00-\x1f\x7f]/.test(body)) {
    throw new InputValidationError('POST body 需要 1 至 512 字符的 CSS 选择器');
  }
  return body;
}

// These are serialized into Runtime.evaluate. Keep them self-contained.
export function prepareHover(document, window, selector) {
  let el;
  try { el = document.querySelector(selector); } catch { return { error: 'CSS 选择器无效', code: 'ELEMENT_INVALID_SELECTOR' }; }
  if (!el) return { error: '未找到元素', code: 'ELEMENT_NOT_FOUND' };
  el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
  const rect = el.getBoundingClientRect();
  const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
  const style = window.getComputedStyle(el);
  if (rect.width <= 0 || rect.height <= 0 || !Number.isFinite(x) || !Number.isFinite(y) ||
      x < 0 || y < 0 || x >= window.innerWidth || y >= window.innerHeight ||
      style.display === 'none' || style.visibility === 'hidden' || style.pointerEvents === 'none') {
    return { error: '元素不在可悬停视口内', code: 'ELEMENT_NOT_VISIBLE' };
  }
  const hit = document.elementFromPoint(x, y);
  if (!hit || (hit !== el && !el.contains(hit))) return { error: '元素中心被遮挡', code: 'ELEMENT_OBSCURED' };
  return { x, y, tag: el.tagName };
}

export function observeHover(document, selector, x, y) {
  try {
    const el = document.querySelector(selector);
    if (!el) return { hovered: false, code: 'ELEMENT_NOT_FOUND' };
    const hit = document.elementFromPoint(x, y);
    return { hovered: Boolean((hit === el || el.contains(hit)) && el.matches(':hover')) };
  } catch { return { hovered: null, code: 'HOVER_OBSERVATION_UNAVAILABLE' }; }
}

export function parseViewportRequest(body) {
  const value = parseJson(body);
  exactFields(value, ['width', 'height']);
  if (!Number.isInteger(value.width) || value.width < 200 || value.width > 4096 ||
      !Number.isInteger(value.height) || value.height < 200 || value.height > 4096) {
    throw new InputValidationError('CSS 视口宽高须为 200 至 4096 的整数');
  }
  return { width: value.width, height: value.height, deviceScaleFactor: 1, mobile: false };
}
