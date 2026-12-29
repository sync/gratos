/** What the entries of an Lru may weigh together, and what one weighs. */
export interface LruWeight<V> {
  readonly max: number;
  readonly of: (value: V) => number;
}

/**
 * A least-recently-used map over Map's insertion order: at most `max` entries, and with `weight`,
 * at most that weight in all, though the last entry set always stays. A `max` of 0 stores nothing.
 */
export class Lru<K, V> {
  readonly #max: number;
  readonly #weight: LruWeight<V> | undefined;
  readonly #map = new Map<K, V>();
  #held = 0;

  constructor(max: number, weight?: LruWeight<V>) {
    this.#max = Math.max(0, Math.floor(max));
    this.#weight = weight;
  }

  get size(): number {
    return this.#map.size;
  }

  get(key: K): V | undefined {
    const value = this.#map.get(key);
    if (value !== undefined) {
      this.#map.delete(key);
      this.#map.set(key, value);
    }
    return value;
  }

  set(key: K, value: V): void {
    if (this.#max === 0) {
      return;
    }
    this.#remove(key);
    this.#map.set(key, value);
    this.#held += this.#weight?.of(value) ?? 0;
    while (
      this.#map.size > this.#max ||
      (this.#map.size > 1 && this.#held > (this.#weight?.max ?? 0))
    ) {
      const oldest = this.#map.keys().next();
      if (oldest.done === true) {
        break;
      }
      this.#remove(oldest.value);
    }
  }

  clear(): void {
    this.#map.clear();
    this.#held = 0;
  }

  #remove(key: K): void {
    const value = this.#map.get(key);
    if (value !== undefined) {
      this.#held -= this.#weight?.of(value) ?? 0;
      this.#map.delete(key);
    }
  }
}
