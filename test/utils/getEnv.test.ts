import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { getEnv } from '../../src/env.ts';

const name = 'TINYGLOBBY_GET_ENV_TEST';
const global = globalThis as { Deno?: unknown };

function fakeDeno(state: string) {
  const queries: unknown[] = [];
  global.Deno = {
    permissions: {
      querySync(descriptor: unknown) {
        queries.push(descriptor);
        return { state };
      }
    }
  };
  return queries;
}

describe('getEnv', () => {
  beforeEach(() => {
    process.env[name] = 'value';
  });

  afterEach(() => {
    delete process.env[name];
    delete global.Deno;
  });

  test('reads process.env outside Deno', () => {
    assert.strictEqual(getEnv(name), 'value');
  });

  test('reads process.env under Deno when access is granted', () => {
    const queries = fakeDeno('granted');
    assert.strictEqual(getEnv(name), 'value');
    assert.deepStrictEqual(queries, [{ name: 'env', variable: name }]);
  });

  for (const state of ['prompt', 'denied']) {
    test(`returns undefined under Deno when access is ${state}`, () => {
      fakeDeno(state);
      assert.strictEqual(getEnv(name), undefined);
    });
  }
});
