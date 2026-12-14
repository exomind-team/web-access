import test from 'node:test';
import assert from 'node:assert/strict';
import { CdpCommandError, settleCdpResponse, prepareClick, finishClickObservation, summarizeClick, mouseClickSequence } from '../scripts/cdp-click-diagnostics.mjs';

test('CDP success resolves and protocol error rejects with method, code, and message', async () => {
  let resolve;
  let reject;
  const success = new Promise((a, b) => { resolve = a; reject = b; });
  settleCdpResponse({ id: 1, result: {} }, { resolve, reject, method: 'Runtime.evaluate' });
  assert.deepEqual(await success, { id: 1, result: {} });

  const failure = new Promise((a, b) => { resolve = a; reject = b; });
  settleCdpResponse({ id: 2, error: { code: -32000, message: 'No target' } },
    { resolve, reject, method: 'Input.dispatchMouseEvent' });
  await assert.rejects(failure, (error) => error instanceof CdpCommandError &&
    error.method === 'Input.dispatchMouseEvent' && error.code === -32000 &&
    error.cdpMessage === 'No target');
});

function clickFixture({ hit = true, width = 80 } = {}) {
  const listeners = new Map();
  const el = {
    tagName: 'BUTTON', textContent: 'Open', scrollIntoView() {},
    getBoundingClientRect: () => ({ left: 20, top: 30, width, height: 40 }),
    contains: (other) => other === el,
  };
  const document = {
    querySelector: () => el,
    elementFromPoint: () => hit ? el : {},
    addEventListener: (type, fn) => listeners.set(type, fn),
    removeEventListener: (type, fn) => { if (listeners.get(type) === fn) listeners.delete(type); },
  };
  const window = {
    innerWidth: 400, innerHeight: 300,
    getComputedStyle: () => ({ display: 'block', visibility: 'visible', pointerEvents: 'auto' }),
    setTimeout: (fn) => { window.expire = fn; return 1; },
    clearTimeout: () => { window.expire = null; },
  };
  return { document, window, el, listeners };
}

test('covered or non-visible target does not arm or report a click', () => {
  for (const options of [{ hit: false }, { width: 0 }]) {
    const fixture = clickFixture(options);
    const result = prepareClick(fixture.document, fixture.window, '#button', 'token');
    assert.match(result.code, /^ELEMENT_/);
    assert.equal(fixture.listeners.size, 0);
  }
});

test('observes trusted click on the target and removes temporary listeners', () => {
  const fixture = clickFixture();
  const coord = prepareClick(fixture.document, fixture.window, '#button', 'token');
  assert.equal(coord.x, 60);
  fixture.listeners.get('mousedown')({ type: 'mousedown', target: fixture.el, isTrusted: true });
  fixture.listeners.get('click')({ type: 'click', target: fixture.el, isTrusted: true });
  const result = finishClickObservation(fixture.window, 'token');
  assert.equal(result.observed, true);
  assert.equal(result.trusted, true);
  assert.deepEqual(result.events.map((event) => event.type), ['mousedown', 'click']);
  assert.equal(fixture.listeners.size, 0);
});

test('accepted input without a page click remains unobserved', () => {
  const fixture = clickFixture();
  prepareClick(fixture.document, fixture.window, '#button', 'token');
  const result = finishClickObservation(fixture.window, 'token');
  assert.equal(result.observed, false);
  assert.equal(result.trusted, false);
  assert.deepEqual({ clicked: summarizeClick(result, true, true).clicked,
    sent: summarizeClick(result, true, true).sent,
    status: summarizeClick(result, true, true).status },
    { clicked: false, sent: true, status: 409 });
  assert.equal(fixture.listeners.size, 0);
});

test('lost observation context does not claim an observed click', () => {
  assert.deepEqual(summarizeClick(undefined, true, true), {
    clicked: false, sent: true, observed: null, trusted: null, events: [],
    code: 'CLICK_OBSERVATION_UNAVAILABLE', status: 202,
  });
});

test('observation expiry cleans listeners if result cannot be collected', () => {
  const fixture = clickFixture();
  prepareClick(fixture.document, fixture.window, '#button', 'token');
  fixture.window.expire();
  assert.equal(fixture.listeners.size, 0);
  assert.equal(fixture.window.__webAccessClickObservation, undefined);
  assert.equal(finishClickObservation(fixture.window, 'token').observed, null);
});

test('mouse sequence moves to the verified coordinate before press and release', () => {
  assert.deepEqual(mouseClickSequence(60, 50), [
    { type: 'mouseMoved', x: 60, y: 50, button: 'none' },
    { type: 'mousePressed', x: 60, y: 50, button: 'left', clickCount: 1 },
    { type: 'mouseReleased', x: 60, y: 50, button: 'left', clickCount: 1 },
  ]);
});
