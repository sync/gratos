type BatchLoader<K, V> = (keys: readonly K[]) => Promise<readonly V[]>;

type Pending<V> = { resolve: (value: V) => void; reject: (error: unknown) => void };

class DataLoader<K, V> {
  _batchLoadFn: BatchLoader<K, V>;
  _queue: { key: K; pending: Pending<V> }[] = [];
  constructor(batchLoadFn: BatchLoader<K, V>) {
    this._batchLoadFn = batchLoadFn;
  }
  load(key: K): Promise<V> {
    if (this._queue.length === 0) {
      process.nextTick(() => this._dispatchQueue());
    }
    return new Promise((resolve, reject) => {
      this._queue.push({ key, pending: { resolve, reject } });
    });
  }
  _dispatchQueue() {
    const queue = this._queue;
    this._queue = [];
    // Promise.try turns a batch function that throws into a rejection, so every load settles.
    Promise.try(() => this._batchLoadFn(queue.map((item) => item.key))).then(
      (values) => queue.forEach((item, i) => item.pending.resolve(values[i] as V)),
      (error) => queue.forEach((item) => item.pending.reject(error)),
    );
  }
}
