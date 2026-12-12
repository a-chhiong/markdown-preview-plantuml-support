/**
 * Bounded O(1) Least-Recently-Used cache backed by Map insertion order.
 */
export class LruCache<K, V> {
  private readonly map = new Map<K, V>();
  private readonly maxEntries: number;

  public constructor(maxEntries: number = 100) {
    this.maxEntries = Math.max(1, Math.floor(maxEntries));
  }

  public get(key: K): V | undefined {
    const value = this.map.get(key);
    if (value === undefined) {
      return undefined;
    }
    this.map.delete(key);
    this.map.set(key, value);
    return value;
  }

  public set(key: K, value: V): void {
    if (this.map.has(key)) {
      this.map.delete(key);
    } else if (this.map.size >= this.maxEntries) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey !== undefined) {
        this.map.delete(oldestKey);
      }
    }
    this.map.set(key, value);
  }

  public get size(): number {
    return this.map.size;
  }

  public clear(): void {
    this.map.clear();
  }
}
