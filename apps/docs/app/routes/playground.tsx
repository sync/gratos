// The playground (docs/plan.html D7): /playground runs any query against this site's own schema,
// on /graphql/playground (src/playground.ts), and shows each payload as the server sent it, as it
// arrives, numbered, with its arrival time. @defer and @stream work, labelled or not: its fetcher
// (app/playground/run.ts) reads the multipart body but never converts it for Relay.
//
// The query and its variables live in the URL (?query=…&variables=…), so a link can open one: the
// docs' "Open in playground" links do (scripts/content.ts). The page renders without JavaScript,
// its editor in the HTML with the URL's query; running it needs JavaScript, and the page says so
// (Run is disabled until the page has hydrated). Running replaces the URL with the query that ran.
//
// The editor is a plain textarea: Tab indents two spaces, Escape then Tab leaves it, and ⌘ Enter
// (Ctrl Enter) runs from either field.
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { KeyboardEvent } from "react";
import { Link, useLocation, useSearchParams } from "react-router";

import { MAX_PAGE_SIZE, PLAYGROUND_LIMITS } from "../../src/playground/limits.ts";
import { historyKey } from "../compile/address.ts";
import { parseVariables, runQuery } from "../playground/run.ts";
import type { Head, Payload } from "../playground/run.ts";
import { GITHUB } from "../site.ts";

/** The query the page opens with when the URL names none: a page, its related pages deferred. */
export const DEFAULT_QUERY = `query RelayPage {
  page(slug: "relay") {
    title
    ... @defer {
      related(first: 3) {
        edges {
          node {
            title
            slug
          }
        }
      }
    }
  }
}
`;

/** A few queries to start from, each a link (they work without JavaScript). */
export const EXAMPLES: ReadonlyArray<{ readonly label: string; readonly query: string }> = [
  { label: "A page, its related pages deferred", query: DEFAULT_QUERY },
  {
    label: "The changelog, streamed",
    query: `query Changelog {
  changelog(first: 4) {
    edges @stream(initialCount: 1) {
      node {
        package
        version
      }
    }
  }
}
`,
  },
  {
    label: "Search, with snippets",
    query: `query Search {
  search(query: "defer") {
    hits {
      title
      url
      snippet
    }
  }
}
`,
  },
];

/** The playground's URL for `query` (and its variables, when there are any). */
export const playgroundHref = (query: string, variables = ""): string => {
  const params = new URLSearchParams({ query });
  if (variables.trim() !== "") {
    params.set("variables", variables);
  }
  return `/playground?${params.toString()}`;
};

/** The limits /graphql/playground keeps (src/playground/limits.ts). */
const LIMITS = [
  "queries only",
  `${String(MAX_PAGE_SIZE)} items per list`,
  `${String(PLAYGROUND_LIMITS.deadlineMs / 1000)} s per request`,
  `${String(PLAYGROUND_LIMITS.maxConcurrent)} operations at once`,
  `${String(PLAYGROUND_LIMITS.maxDepth)} levels deep`,
  `aliases of ${String(PLAYGROUND_LIMITS.maxAliasLength)} characters`,
  // The estimate of src/playground/cost.ts: a field 1, a large one its KiB, a list times its length.
  `cost ${PLAYGROUND_LIMITS.maxCost.toLocaleString("en")} at most`,
  `${PLAYGROUND_LIMITS.maxTokens.toLocaleString("en")} tokens`,
  `${String(PLAYGROUND_LIMITS.maxBodyBytes / 1024)} KiB per request`,
  `${String(PLAYGROUND_LIMITS.maxResponseBytes / 1024 / 1024)} MiB per answer`,
];

type State =
  | { readonly kind: "idle" }
  | { readonly kind: "invalid"; readonly message: string }
  | { readonly kind: "running"; readonly head?: Head | undefined }
  | { readonly kind: "done"; readonly head: Head; readonly ms: number; readonly complete: boolean }
  | { readonly kind: "stopped"; readonly head?: Head | undefined }
  | { readonly kind: "failed"; readonly message: string; readonly head?: Head | undefined };

const plural = (count: number, one: string) => `${String(count)} ${one}${count === 1 ? "" : "s"}`;

/** The format a Content-Type names, for the status line. */
const formatOf = (contentType: string): string => {
  const type = contentType.split(";")[0]?.trim() ?? "";
  const spec = /incrementalSpec=("?)([^";]+)\1/i.exec(contentType);
  return spec === null ? type : `${type}, incrementalSpec=${spec[2] ?? ""}`;
};

const headText = (head: Head) => `${String(head.status)} · ${formatOf(head.contentType)}`;

/** What the status line says. */
const statusText = (state: State, payloads: number): string => {
  switch (state.kind) {
    case "idle":
      return "Run a query to see each payload as the server sends it.";
    case "invalid":
      return `The variables are not valid JSON: ${state.message}`;
    case "running":
      return state.head === undefined
        ? "Running…"
        : `${headText(state.head)} · ${plural(payloads, "payload")} so far…`;
    case "done":
      return state.complete
        ? `${headText(state.head)} · ${plural(payloads, "payload")} in ${String(Math.round(state.ms))} ms`
        : `${headText(state.head)} · the response ended before its last payload (the ${String(PLAYGROUND_LIMITS.deadlineMs / 1000)} s deadline, or a lost connection).`;
    case "stopped":
      return `Stopped${state.head === undefined ? "" : `: ${headText(state.head)}`} · ${plural(payloads, "payload")}.`;
    case "failed":
      return `The request failed: ${state.message}`;
  }
};

/** Inserts `text` at the caret, as typing would (so undo works where the browser supports it). */
const insertAtCaret = (field: HTMLTextAreaElement, text: string) => {
  // execCommand is the one way to keep the field's undo history; setRangeText where it fails.
  if (!document.execCommand("insertText", false, text)) {
    field.setRangeText(text, field.selectionStart, field.selectionEnd, "end");
  }
};

const subscribeNothing = () => () => {};
const onClient = () => true;
const onServer = () => false;

function Editor({
  entryKey,
  query,
  variables,
}: {
  /** The history entry this editor was rendered for: its key (historyKey). */
  readonly entryKey: string | undefined;
  readonly query: string;
  readonly variables: string;
}) {
  const queryField = useRef<HTMLTextAreaElement>(null);
  const variablesField = useRef<HTMLTextAreaElement>(null);
  const current = useRef<AbortController | undefined>(undefined);
  const escaped = useRef(false);
  // False in the server render and the hydration, true once the page runs: Run waits for it.
  const hydrated = useSyncExternalStore(subscribeNothing, onClient, onServer);
  const [state, setState] = useState<State>({ kind: "idle" });
  const [payloads, setPayloads] = useState<ReadonlyArray<Payload>>([]);

  useEffect(() => {
    return () => {
      current.current?.abort();
    };
  }, []);

  const run = async () => {
    const text = queryField.current?.value ?? "";
    const variablesText = variablesField.current?.value ?? "";
    const parsed = parseVariables(variablesText);
    current.current?.abort();
    if (!parsed.ok) {
      current.current = undefined;
      setState({ kind: "invalid", message: parsed.message });
      setPayloads([]);
      return;
    }
    const controller = new AbortController();
    current.current = controller;
    const live = () => current.current === controller;
    // The URL holds the query that ran, so it can be shared; React Router's own state is kept. While
    // a Back or Forward waits for its page, the browser is on that page's entry, not this one's.
    if (historyKey() === entryKey) {
      window.history.replaceState(window.history.state, "", playgroundHref(text, variablesText));
    }
    let head: Head | undefined;
    setState({ kind: "running" });
    setPayloads([]);
    try {
      const ran = await runQuery({
        query: text,
        variables: parsed.value,
        signal: controller.signal,
        onHead: (received) => {
          head = received;
          if (live()) {
            setState({ kind: "running", head: received });
          }
        },
        onPayload: (payload) => {
          if (live()) {
            setPayloads((previous) => [...previous, payload]);
          }
        },
      });
      if (live() && head !== undefined) {
        setState({ kind: "done", head, ms: ran.ms, complete: ran.complete });
      }
    } catch (error) {
      if (!live()) {
        return;
      }
      setState(
        controller.signal.aborted
          ? { kind: "stopped", head }
          : {
              kind: "failed",
              head,
              message: error instanceof Error ? error.message : String(error),
            },
      );
    } finally {
      if (live()) {
        current.current = undefined;
      }
    }
  };

  const stop = () => {
    current.current?.abort();
  };

  /** ⌘ Enter or Ctrl Enter runs, from either field. */
  const onKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      void run();
    }
  };

  /** In the query: Tab indents, Shift Tab is left alone, and Escape then Tab leaves the field. */
  const onQueryKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Escape") {
      escaped.current = true;
      return;
    }
    const leaving = escaped.current;
    escaped.current = false;
    if (
      event.key === "Tab" &&
      !leaving &&
      !event.shiftKey &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey
    ) {
      event.preventDefault();
      insertAtCaret(event.currentTarget, "  ");
    }
  };

  const running = state.kind === "running";
  return (
    <div className="playground">
      <form
        className="playground-editor"
        aria-label="Query"
        onKeyDown={onKeyDown}
        onSubmit={(event) => {
          event.preventDefault();
          void run();
        }}
      >
        <div className="playground-field">
          <label htmlFor="playground-query" className="playground-label">
            Query
          </label>
          <textarea
            id="playground-query"
            ref={queryField}
            name="query"
            className="playground-code playground-query"
            defaultValue={query}
            rows={18}
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            autoCorrect="off"
            wrap="off"
            aria-describedby="playground-keys"
            onKeyDown={onQueryKeyDown}
          />
          <p id="playground-keys" className="playground-help">
            Tab indents; Esc, then Tab, leaves the editor.{" "}
            <span className="kbd-mac">
              <kbd>⌘</kbd> <kbd>Enter</kbd>
            </span>
            <span className="kbd-other">
              <kbd>Ctrl</kbd> <kbd>Enter</kbd>
            </span>{" "}
            runs.
          </p>
        </div>
        <div className="playground-field">
          <label htmlFor="playground-variables" className="playground-label">
            Variables <span className="playground-label-note">JSON, optional</span>
          </label>
          <textarea
            id="playground-variables"
            ref={variablesField}
            name="variables"
            className="playground-code playground-variables"
            defaultValue={variables}
            rows={3}
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            autoCorrect="off"
            wrap="off"
            placeholder={'{ "slug": "relay" }'}
          />
        </div>
        <div className="playground-actions">
          <button
            type="submit"
            className="button button-primary playground-run"
            disabled={!hydrated}
            data-testid="playground-run"
          >
            Run
          </button>
          {running ? (
            <button type="button" className="button playground-stop" onClick={stop}>
              Stop
            </button>
          ) : null}
        </div>
        <noscript>
          <p className="playground-noscript">
            Running a query needs JavaScript. The editor works without it, and this page&apos;s
            address keeps its query.
          </p>
        </noscript>
      </form>
      <section className="playground-output" aria-labelledby="playground-response-title">
        <h2 id="playground-response-title" className="playground-label">
          Response
        </h2>
        <p
          className="playground-status"
          role="status"
          data-state={state.kind}
          data-testid="playground-status"
        >
          {statusText(state, payloads.length)}
        </p>
        {payloads.length === 0 ? null : (
          <ol className="playground-payloads" data-testid="playground-payloads">
            {payloads.map((payload) => (
              <li key={payload.n} className="playground-payload" data-testid="playground-payload">
                <p className="playground-payload-head">
                  <span>Payload {payload.n}</span>
                  <span className="playground-payload-time">+{Math.round(payload.ms)} ms</span>
                </p>
                <pre
                  className="playground-json"
                  tabIndex={0}
                  aria-label={`Payload ${String(payload.n)}, at ${String(Math.round(payload.ms))} ms`}
                >
                  <code>{payload.text}</code>
                </pre>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}

export default function Playground() {
  const [params] = useSearchParams();
  const { key } = useLocation();
  const query = params.get("query") ?? DEFAULT_QUERY;
  const variables = params.get("variables") ?? "";
  return (
    <main className="playground-page" id="content" tabIndex={-1}>
      <title>Playground · Gratos</title>
      <header className="playground-intro">
        <p className="eyebrow">Playground</p>
        <h1>Query this site</h1>
        <p className="playground-lede">
          These docs are served by a Gratos schema. Run any query against it: each payload shows as
          the server sends it, <code>@defer</code> and <code>@stream</code> included. The schema is{" "}
          <a href={`${GITHUB}/blob/main/apps/docs/src/generated/schema.graphql`}>
            <code>schema.graphql</code>
          </a>
          ; <Link to="/docs/relay">the Relay guide</Link> shows how the site reads it.
        </p>
        <ul className="playground-limits" aria-label="Limits">
          {LIMITS.map((limit) => (
            <li key={limit}>{limit}</li>
          ))}
        </ul>
        <nav className="playground-examples" aria-label="Examples">
          <span className="playground-examples-title">Examples</span>
          {EXAMPLES.map((example) => (
            <Link key={example.label} to={playgroundHref(example.query)}>
              {example.label}
            </Link>
          ))}
        </nav>
      </header>
      {/* A new address (an example, an "Open in playground" link) opens a new editor. */}
      <Editor
        key={key}
        // React Router's key for an entry without one (historyKey reads undefined there).
        entryKey={key === "default" ? undefined : key}
        query={query}
        variables={variables}
      />
    </main>
  );
}
