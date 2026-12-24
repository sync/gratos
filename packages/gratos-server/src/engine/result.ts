// What an execution produces, as the core and its hooks deal in it.

/** An error of a result, as a hook receives it. */
export interface GqlResultError {
  readonly message: string;
  /** Where in the result it is, from the root: `["orders", 0, "total"]`. None for a request error. */
  readonly path?: ReadonlyArray<string | number> | undefined;
  /** Where in the document it comes from. */
  readonly locations?:
    | ReadonlyArray<{ readonly line: number; readonly column: number }>
    | undefined;
  // oxlint-disable-next-line quality/no-unsafe-dictionary-type -- each error has its own extensions.
  readonly extensions?: Readonly<Record<string, unknown>> | undefined;
  /**
   * What a resolver threw, by which `maskErrors()` knows an unexpected error. A copy
   * (`{ ...error, message }`) keeps it. It is never sent to the client.
   */
  readonly originalError?: Error | undefined;
}

/** An execution's result: a single one, a part of an incremental one, or a subscription's event. */
export interface GqlResult {
  readonly errors?: ReadonlyArray<GqlResultError> | undefined;
  // oxlint-disable-next-line quality/no-unsafe-dictionary-type -- each operation has its own data.
  readonly data?: Readonly<Record<string, unknown>> | null | undefined;
  // oxlint-disable-next-line quality/no-unsafe-dictionary-type -- plugins add their own.
  readonly extensions?: Readonly<Record<string, unknown>> | undefined;
}

/** A deferred fragment or a stream an incremental result announces. */
export interface PendingEntry {
  readonly id: string;
  readonly path: ReadonlyArray<string | number>;
  readonly label?: string | undefined;
}

/** What a later part of an incremental result adds: at `path`, or to the announced `id`. */
export interface IncrementalEntry {
  readonly errors?: ReadonlyArray<GqlResultError> | undefined;
  readonly data?: unknown;
  readonly items?: ReadonlyArray<unknown> | null | undefined;
  readonly path?: ReadonlyArray<string | number> | undefined;
  readonly label?: string | undefined;
  readonly id?: string | undefined;
  readonly subPath?: ReadonlyArray<string | number> | undefined;
  readonly extensions?: GqlResult["extensions"];
}

/** A deferred fragment or a stream that finished, with its errors if it failed. */
export interface CompletedEntry {
  readonly id: string;
  readonly errors?: ReadonlyArray<GqlResultError> | undefined;
}

/** A later part of an incremental result, as `onResult` receives it. */
export interface IncrementalPayload extends GqlResult {
  readonly pending?: ReadonlyArray<PendingEntry> | undefined;
  readonly incremental?: ReadonlyArray<IncrementalEntry> | undefined;
  readonly completed?: ReadonlyArray<CompletedEntry> | undefined;
  readonly hasNext?: boolean | undefined;
}

/** Results pulled one at a time. */
export interface ResultStream<Result> {
  readonly next: () => Promise<IteratorResult<Result, void>>;
  /** Stops the work, and settles once its cleanup is over. */
  readonly return: () => Promise<void>;
}

/** An incremental (`@defer`/`@stream`) execution: its first result, then the rest. */
export interface IncrementalResults {
  readonly initialResult: GqlResult & {
    readonly pending?: ReadonlyArray<PendingEntry> | undefined;
  };
  readonly subsequentResults: ResultStream<IncrementalPayload & { readonly hasNext: boolean }>;
}

/** An open subscription: one result for each event of its source. */
export interface SubscriptionEvents {
  readonly events: ResultStream<GqlResult>;
}

/** What an execution gives: one result, an incremental one, or a subscription's events. */
export type Executed = GqlResult | IncrementalResults | SubscriptionEvents;
