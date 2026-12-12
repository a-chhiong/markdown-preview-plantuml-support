import { describe, expect, it } from 'vitest';
import { LruCache } from '../src/preview/lruCache';

describe('LruCache', () => {
  it('evicts the least-recently-used entry when capacity is exceeded', () => {
    const cache = new LruCache<string, string>(2);
    cache.set('a', '1');
    cache.set('b', '2');
    expect(cache.get('a')).toBe('1'); // promotes 'a' to MRU; 'b' is now LRU
    cache.set('c', '3');

    expect(cache.size).toBe(2);
    expect(cache.get('b')).toBeUndefined();
    expect(cache.get('a')).toBe('1');
    expect(cache.get('c')).toBe('3');
  });

  it('updates existing keys in place without evicting others', () => {
    const cache = new LruCache<string, number>(2);
    cache.set('k1', 10);
    cache.set('k2', 20);
    cache.set('k1', 15);
    cache.set('k3', 30);

    expect(cache.get('k2')).toBeUndefined();
    expect(cache.get('k1')).toBe(15);
    expect(cache.get('k3')).toBe(30);
  });

  it('clears all entries', () => {
    const cache = new LruCache<string, string>(5);
    cache.set('x', 'y');
    cache.clear();
    expect(cache.size).toBe(0);
    expect(cache.get('x')).toBeUndefined();
  });
});
