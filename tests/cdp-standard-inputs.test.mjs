import test from 'node:test';
import assert from 'node:assert/strict';
import {
  InputValidationError, requireTarget, parseKeyRequest, keyEventSequence, dispatchKeySequence,
  parseHoverSelector, prepareHover, observeHover, parseViewportRequest,
} from '../scripts/cdp-standard-inputs.mjs';

test('accepts only a bounded existing target identifier', () => {
  assert.equal(requireTarget('ABC123-def_456'), 'ABC123-def_456');
  for (const id of [undefined, '', 'bad target', '../target', 'x'.repeat(129)]) {
    assert.throws(() => requireTarget(id), InputValidationError);
  }
});

test('keyboard request is an exact whitelist and Shift applies only to Tab', () => {
  assert.deepEqual(parseKeyRequest('{"key":"Tab","shift":true}'), { key: 'Tab', shift: true });
  for (const key of ['Enter', 'Space', 'Escape']) {
    assert.deepEqual(parseKeyRequest(JSON.stringify({ key })), { key, shift: false });
  }
  for (const body of ['{', '{}', '{"key":"A"}', '{"key":"Enter","shift":true}',
    '{"key":"Tab","shift":"yes"}', '{"key":"Tab","code":"KeyA"}']) {
    assert.throws(() => parseKeyRequest(body), InputValidationError);
  }
});

test('Shift+Tab presses and releases Shift around Tab with CDP modifier state', () => {
  const sequence = keyEventSequence({ key: 'Tab', shift: true });
  assert.deepEqual(sequence.map(({ type, key }) => `${type}:${key}`),
    ['keyDown:Shift', 'keyDown:Tab', 'keyUp:Tab', 'keyUp:Shift']);
  assert.deepEqual(sequence.map(({ modifiers }) => modifiers), [8, 8, 8, 0]);
  assert.equal(sequence[1].windowsVirtualKeyCode, 9);
  assert.equal(keyEventSequence({ key: 'Space' })[0].text, ' ');
  assert.equal(keyEventSequence({ key: 'Enter' })[0].text, '\r');
});

test('key dispatch uses only Input.dispatchKeyEvent and attempts release after a failure', async () => {
  const calls = [];
  await dispatchKeySequence(async (method, params) => { calls.push({ method, params }); }, { key: 'Escape' });
  assert.deepEqual(calls.map(call => call.method), ['Input.dispatchKeyEvent', 'Input.dispatchKeyEvent']);

  const failure = new Error('CDP failure');
  const partial = [];
  await assert.rejects(dispatchKeySequence(async (method, params) => {
    partial.push(params);
    if (partial.length === 3) throw failure;
  }, { key: 'Tab', shift: true }), error => error === failure);
  assert.deepEqual(partial.slice(3).map(({ type, key }) => `${type}:${key}`),
    ['keyUp:Tab', 'keyUp:Shift']);
});

function hoverFixture({ obscured = false, visible = true, hovered = true } = {}) {
  const element = {
    tagName: 'BUTTON', scrollIntoView() {},
    getBoundingClientRect: () => ({ left: 20, top: 30, width: visible ? 80 : 0, height: 40 }),
    contains: other => other === element,
    matches: selector => selector === ':hover' && hovered,
  };
  const document = {
    querySelector: selector => selector === '#button' ? element : null,
    elementFromPoint: () => obscured ? {} : element,
  };
  const window = {
    innerWidth: 400, innerHeight: 300,
    getComputedStyle: () => ({ display: 'block', visibility: 'visible', pointerEvents: 'auto' }),
  };
  return { document, window };
}

test('hover requires a visible, unobscured CSS target and reports observation separately', () => {
  assert.equal(parseHoverSelector('#button'), '#button');
  for (const selector of ['', 'x'.repeat(513), 'a\nbody']) {
    assert.throws(() => parseHoverSelector(selector), InputValidationError);
  }
  const fixture = hoverFixture();
  assert.deepEqual(prepareHover(fixture.document, fixture.window, '#button'), { x: 60, y: 50, tag: 'BUTTON' });
  assert.deepEqual(observeHover(fixture.document, '#button', 60, 50), { hovered: true });
  assert.deepEqual(observeHover(hoverFixture({ hovered: false }).document, '#button', 60, 50), { hovered: false });
  assert.equal(prepareHover(hoverFixture({ obscured: true }).document, fixture.window, '#button').code, 'ELEMENT_OBSCURED');
  assert.equal(prepareHover(hoverFixture({ visible: false }).document, fixture.window, '#button').code, 'ELEMENT_NOT_VISIBLE');
});

test('viewport accepts only bounded CSS dimensions and has no raw CDP parameters', () => {
  assert.deepEqual(parseViewportRequest('{"width":375,"height":812}'),
    { width: 375, height: 812, deviceScaleFactor: 1, mobile: false });
  for (const body of ['{}', '{"width":0,"height":812}', '{"width":375.5,"height":812}',
    '{"width":375,"height":5000}', '{"width":375,"height":812,"mobile":true}',
    '{"width":375,"height":812,"scale":3}']) {
    assert.throws(() => parseViewportRequest(body), InputValidationError);
  }
});
