import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

function worker() {
  const handlers = new Map();
  const displayed = [];
  const self = {
    addEventListener: (event, handler) => handlers.set(event, handler),
    registration: { showNotification: async (title, options) => displayed.push({ title, options }) },
  };
  vm.runInNewContext(readFileSync(new URL('../../../public/sw.js', import.meta.url), 'utf8'), { self, console });
  return {
    displayed,
    async push(payload) {
      let completion;
      handlers.get('push')({ data: { json: () => payload }, waitUntil: promise => { completion = promise; } });
      await completion;
    },
  };
}

test('scheduled pushes request audible system notification and preserve their distinct tag', async () => {
  const app = worker();
  await app.push({ title: 'APY: Morning Check', body: 'Mark your periods.', tag: 'attendance-1-2026-10-30' });
  assert.equal(app.displayed.length, 1);
  assert.equal(app.displayed[0].title, 'APY: Morning Check');
  assert.equal(app.displayed[0].options.silent, false);
  assert.equal(app.displayed[0].options.renotify, true);
  assert.equal(app.displayed[0].options.tag, 'attendance-1-2026-10-30');
});

test('APK notification keeps the download target carried by the server', async () => {
  const app = worker();
  await app.push({ title: 'APY update', data: { type: 'apk_update', version: '1.4.7', url: 'https://github.com/Charan610/APY/releases/download/v1.4.7/APY.apk' } });
  assert.equal(app.displayed[0].options.data.url, 'https://github.com/Charan610/APY/releases/download/v1.4.7/APY.apk');
  assert.equal(app.displayed[0].options.data.type, 'apk_update');
});
