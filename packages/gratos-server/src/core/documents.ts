// The document cache (docs/plan.html M4a): an LRU keyed by (schema generation, query text) that
// stores parsed, validated documents only, bounded by their number and by the memory they keep. Each entry keys per-operation plugin state by the
// selected operation, so one document holding a mutation and a query never shares a compilation.
import type { CountedDocument } from "../engine/documents.ts";
import type { Document, Operation } from "../engine/graphql.ts";
import { Lru } from "./lru.ts";

/** The per-operation identity handed to plugins as `operationKey`. */
export interface OperationEntry {
  readonly operation: Operation;
}

export interface DocumentEntry {
  readonly document: Document;
  /** About how many bytes the entry keeps in memory. */
  readonly bytes: number;
  readonly operations: Map<Operation, OperationEntry>;
}

export const operationEntry = (entry: DocumentEntry, operation: Operation): OperationEntry => {
  let found = entry.operations.get(operation);
  if (found === undefined) {
    found = { operation };
    entry.operations.set(operation, found);
  }
  return found;
};

/** What a character of a document's text, and a token of it once parsed, keep in memory at most. */
const CHARACTER_BYTES = 2;
const TOKEN_BYTES = 100;

/**
 * What the cache may keep for each entry it has room for, on average: many times an ordinary
 * query, so only very large ones make it hold fewer than `max`.
 */
const ENTRY_BYTES = 64 * 1024;

export class DocumentCache {
  readonly #lru: Lru<string, DocumentEntry>;

  constructor(max: number) {
    this.#lru = new Lru(max, { max: max * ENTRY_BYTES, of: ({ bytes }) => bytes });
  }

  get size(): number {
    return this.#lru.size;
  }

  get(generation: number, query: string): DocumentEntry | undefined {
    return this.#lru.get(`${generation}\u0000${query}`);
  }

  set(generation: number, query: string, { document, tokenCount }: CountedDocument): DocumentEntry {
    const bytes = query.length * CHARACTER_BYTES + tokenCount * TOKEN_BYTES;
    const entry: DocumentEntry = { document, bytes, operations: new Map() };
    this.#lru.set(`${generation}\u0000${query}`, entry);
    return entry;
  }

  /** Drops every entry (on a new schema generation; in-flight requests keep their entries). */
  clear(): void {
    this.#lru.clear();
  }
}
