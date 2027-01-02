import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

test('a failed start offers Try again when the browser cannot keep the retry count', () => {
  const html = readFileSync(new URL('./index.html', import.meta.url), 'utf8');
  const guard = html.split('<script>').find((s) => s.includes('taskdesk-boot-retries'))!.split('</script>')[0];
  const root = { innerHTML: '' };
  runInNewContext(guard, {
    document: { getElementById: () => root },
    setTimeout: (run: () => void) => run(),
    sessionStorage: { getItem: () => null, setItem() { throw new Error('Storage full'); } },
    location: { reload: () => assert.fail('would reload forever') },
  });
  assert.match(root.innerHTML, /Try again/);
});
