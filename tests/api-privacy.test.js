const assert = require('node:assert/strict');
const test = require('node:test');
const api = require('../utils/api');

function mockRequest(t, respond) {
  const previous = globalThis.wx;
  globalThis.wx = {
    getStorageSync: () => 'test-session',
    request: respond,
  };
  t.after(() => { globalThis.wx = previous; });
  return t.mock.method(console, 'error', () => {});
}

function logArgs(log) {
  return log.mock.calls.map((call) => call.arguments);
}

test('HTTP failures keep diagnostics without logging the invite code or response body', async (t) => {
  const invite = 'test-invite';
  const log = mockRequest(t, ({ url, success }) => {
    assert.equal(new URL(url).searchParams.get('code'), invite);
    success({
      statusCode: 404,
      data: { detail: { code: 'FAMILY_NOT_FOUND', message: 'Not found' }, debug: 'private-response' },
    });
  });

  await assert.rejects(api.familyPreview(invite), (error) => {
    assert.equal(error.statusCode, 404);
    assert.equal(error.code, 'FAMILY_NOT_FOUND');
    assert.equal(error.message, 'Not found');
    return true;
  });
  assert.deepEqual(logArgs(log), [['[api]', 'FAMILY_NOT_FOUND', 404]]);
});

test('HTTP errors do not retain the full response for caller logs', async (t) => {
  mockRequest(t, ({ success }) => {
    success({ statusCode: 400, data: { detail: { code: 'BAD_REQUEST' }, debug: 'private-response' } });
  });
  await assert.rejects(api.familyPreview('test-invite'), (error) => {
    assert.equal(error.statusCode, 400);
    assert.equal(error.code, 'BAD_REQUEST');
    assert.equal(Object.hasOwn(error, 'body'), false);
    return true;
  });
});

test('network failures do not log the request URL or raw transport error', async (t) => {
  const failure = { errMsg: 'request:fail private transport diagnostic' };
  const log = mockRequest(t, ({ fail }) => fail(failure));
  await assert.rejects(api.familyPreview('test-invite'), (error) => error === failure);
  assert.deepEqual(logArgs(log), [['[api]', 'NETWORK_ERROR']]);
});
