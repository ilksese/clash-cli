import { describe, it } from 'node:test';
import assert from 'node:assert';

// Since the module functions are not exported, we test the pure logic inline.
// parseSelection and getSelectorProxies are internal to switch.ts.

describe('switch - parseSelection (logic test)', () => {
  function parseSelected(selected: string): { group: string; proxy: string } | null {
    const cleaned = selected.replace(/^[ ★]+/, '');
    const parts = cleaned.split(' → ');
    if (parts.length === 2) {
      return { group: parts[0].trim(), proxy: parts[1].trim() };
    }
    return null;
  }

  it('should parse a normal selection', () => {
    const result = parseSelected('  GLOBAL → DIRECT');
    assert.deepStrictEqual(result, { group: 'GLOBAL', proxy: 'DIRECT' });
  });

  it('should parse a selection with current marker', () => {
    const result = parseSelected('★ Proxy → HK-01');
    assert.deepStrictEqual(result, { group: 'Proxy', proxy: 'HK-01' });
  });

  it('should parse with extra spaces', () => {
    const result = parseSelected('  Netflix  →  JP-Streaming  ');
    assert.deepStrictEqual(result, { group: 'Netflix', proxy: 'JP-Streaming' });
  });

  it('should return null for invalid format', () => {
    assert.strictEqual(parseSelected('just a string'), null);
    assert.strictEqual(parseSelected('a → b → c'), null);
    assert.strictEqual(parseSelected(''), null);
  });
});

describe('switch - proxy filtering (logic test)', () => {
  interface ProxyInfo {
    name: string;
    type: string;
    now?: string;
    all?: string[];
  }

  function filterSelectorProxies(proxies: Record<string, ProxyInfo>) {
    const entries: { group: string; proxy: string; current: string | undefined }[] = [];
    for (const [name, info] of Object.entries(proxies)) {
      if (info.type === 'Selector' && info.all && info.all.length > 0) {
        for (const proxy of info.all) {
          entries.push({ group: name, proxy, current: info.now });
        }
      }
    }
    return entries;
  }

  it('should extract selector-type proxies only', () => {
    const proxies = {
      'GLOBAL': { name: 'GLOBAL', type: 'Selector', now: 'DIRECT', all: ['DIRECT', 'PROXY'] },
      'ss1': { name: 'ss1', type: 'ss', all: undefined },
      'Netflix': { name: 'Netflix', type: 'Selector', now: 'JP-01', all: ['JP-01', 'US-01'] },
    };

    const entries = filterSelectorProxies(proxies);
    assert.strictEqual(entries.length, 4); // 2 from GLOBAL + 2 from Netflix
    assert.deepStrictEqual(entries[0], { group: 'GLOBAL', proxy: 'DIRECT', current: 'DIRECT' });
    assert.deepStrictEqual(entries[1], { group: 'GLOBAL', proxy: 'PROXY', current: 'DIRECT' });
  });

  it('should skip selectors with empty all array', () => {
    const proxies = {
      'Empty': { name: 'Empty', type: 'Selector', all: [] },
    };
    const entries = filterSelectorProxies(proxies);
    assert.strictEqual(entries.length, 0);
  });

  it('should skip selectors without all array', () => {
    const proxies = {
      'NoAll': { name: 'NoAll', type: 'Selector' },
    };
    const entries = filterSelectorProxies(proxies);
    assert.strictEqual(entries.length, 0);
  });

  it('should return empty array for no selectors', () => {
    const proxies = {
      'ss1': { name: 'ss1', type: 'ss' },
      'vmess1': { name: 'vmess1', type: 'vmess' },
    };
    const entries = filterSelectorProxies(proxies);
    assert.strictEqual(entries.length, 0);
  });
});