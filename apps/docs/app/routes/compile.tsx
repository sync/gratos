// The compile playground (docs/plan.html "A compile playground", P3): /compile compiles the
// reader's models with Gratos, in their browser. Nothing they type reaches the server: a Web
// Worker (app/compile/session.ts) runs P1's compiler bundle, the engine on TypeScript 5.9.2.
//
// The page opens with an example (?example=<name>, app/compile/examples.ts) and the files the CLI
// generated for it, so its first paint, with or without JavaScript, needs no worker. The worker
// starts on the editor's first focus, never on load; each edit compiles one frame after the last
// keystroke (docs/plan.html "Faster everywhere", S4). The output is text, in two tabs
// (schema.graphql, schema.ts), or Gratos' errors. One option (P6, app/compile/options.ts) picks
// what fields are by default.
//
// The page keeps one worker for its editors: picking an example or opening a link hands it to the
// new editor (CompileSession.handOver), unless a compile is in flight, and leaving /compile ends
// it. The status line shows each compile as it lands; a screen reader hears it from a hidden live
// region only once typing has stopped for ANNOUNCE_AFTER_TYPING_MS, so it is not told every
// keystroke's compile, and at once for what no keystroke caused (loading, a link, a timeout).
//
// The editor is the query playground's plain textarea: Tab indents two spaces, and Escape then
// Tab leaves it.
//
// The code lives in the address (P5, app/compile/address.ts): each edit writes it to the fragment,
// `#code=…`, 300 ms after the last keystroke, whatever the worker is doing, so a reload keeps it
// (a reload after a deploy, when the compiler cannot load, included) and "Copy link" shares it.
// The fragment never reaches the server, which renders the first example: the boot script hides
// that example until the editor, on mount, takes the link's code (app/components/boot.ts). Once
// the reader has edited, or the address holds code, no example is marked current. When the code's
// link is long (LONG_LINK_CHARS), a note under "Copy link" says some apps may cut it.
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { KeyboardEvent, MouseEvent, RefObject } from "react";
import { Link, useLocation, useSearchParams } from "react-router";

import {
  LONG_LINK_CHARS,
  codeHref,
  fragmentCode,
  historyKey,
  longLinkChars,
  saveToAddress,
} from "../compile/address.ts";
import { COMPILE_EXAMPLES, compileExample } from "../compile/examples.ts";
import { DEFAULT_FIELDS, FIELDS, FIELDS_LABELS, fieldsConfig } from "../compile/options.ts";
import type { Fields } from "../compile/options.ts";
import type { GeneratedFile } from "../compile/examples.ts";
import { COMPILE_TIMEOUT_MS, CompileSession } from "../compile/session.ts";
import type { SessionState } from "../compile/session.ts";
import { COMPILE_PENDING } from "../components/boot.ts";
import { copyText } from "../components/html.tsx";

/** How long after the last keystroke an edit compiles: one frame. */
const COMPILE_DEBOUNCE_MS = 16;
/** How long after the last keystroke an edit is written to the address. */
const SAVE_DEBOUNCE_MS = 300;
/** How long after the last keystroke a compile's status is announced. */
const ANNOUNCE_AFTER_TYPING_MS = 300;

/** The page's URL for an example. */
export const compileHref = (name: string): string =>
  `/compile?${new URLSearchParams({ example: name }).toString()}`;

/**
 * What the output shows: the example's CLI files until the first compile, then the worker's;
 * nothing while a link's code waits for its first compile.
 */
type Shown =
  | { readonly kind: "files"; readonly files: ReadonlyArray<GeneratedFile> }
  | { readonly kind: "errors"; readonly message: string }
  | { readonly kind: "none" };

type Status = { readonly kind: "example" } | { readonly kind: "broken-link" } | SessionState;

const statusText = (status: Status): string => {
  switch (status.kind) {
    case "example":
      return "The files the Gratos CLI generates for this example. Edit the code to compile it here.";
    case "broken-link":
      return "The code in this link could not be read, so the page shows an example.";
    case "loading":
      return "Loading compiler…";
    case "compiling":
      return "Compiling…";
    case "compiled":
      return status.result._tag === "Compiled"
        ? `Compiled in ${String(Math.round(status.ms))} ms, in your browser.`
        : "Gratos reported errors.";
    case "timed-out":
      return `The compile took more than ${String(COMPILE_TIMEOUT_MS / 1000)} s, so it was stopped. Edit the code to try again.`;
    case "unavailable":
      return "The compiler could not load: you may be offline, or the site was just updated. Your code is kept in the address: reload the page, or retry.";
  }
};

/** Inserts `text` at the caret, as typing would (so undo works where the browser supports it). */
const insertAtCaret = (field: HTMLTextAreaElement, text: string) => {
  // execCommand is the one way to keep the field's undo history; setRangeText where it fails,
  // which fires no input event: one is sent, so the edit compiles like any other.
  if (!document.execCommand("insertText", false, text)) {
    field.setRangeText(text, field.selectionStart, field.selectionEnd, "end");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  }
};

const subscribeNothing = () => () => {};
const onClient = () => true;
const onServer = () => false;

/** False in the server render and the hydration, true once the page runs. */
const useHydrated = () => useSyncExternalStore(subscribeNothing, onClient, onServer);

function Output({ shown }: { readonly shown: Shown }) {
  const [tab, setTab] = useState(0);
  // Until the tabs work, every file shows, so the page without JavaScript shows them all.
  const hydrated = useHydrated();
  if (shown.kind === "none") {
    return null;
  }
  if (shown.kind === "errors") {
    return (
      <pre
        className="playground-json compile-errors"
        tabIndex={0}
        aria-label="Errors"
        data-testid="compile-errors"
      >
        <code>{shown.message}</code>
      </pre>
    );
  }
  const current = Math.min(tab, shown.files.length - 1);
  return (
    <div className="compile-files">
      <div className="compile-tabs" role="tablist" aria-label="Generated files">
        {shown.files.map((file, index) => (
          <button
            key={file.path}
            type="button"
            role="tab"
            id={`compile-tab-${String(index)}`}
            aria-selected={index === current}
            aria-controls={`compile-panel-${String(index)}`}
            tabIndex={index === current ? 0 : -1}
            className="compile-tab"
            onClick={() => {
              setTab(index);
            }}
            onKeyDown={(event) => {
              const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
              if (step !== 0) {
                event.preventDefault();
                const next = (index + step + shown.files.length) % shown.files.length;
                setTab(next);
                document.getElementById(`compile-tab-${String(next)}`)?.focus();
              }
            }}
          >
            {file.path}
          </button>
        ))}
      </div>
      {shown.files.map((file, index) => (
        <pre
          key={file.path}
          id={`compile-panel-${String(index)}`}
          role="tabpanel"
          aria-labelledby={`compile-tab-${String(index)}`}
          hidden={hydrated && index !== current}
          tabIndex={0}
          className="playground-json compile-file"
          data-testid={`compile-file-${file.path}`}
        >
          <code>{file.content}</code>
        </pre>
      ))}
    </div>
  );
}

function Editor({
  entryKey,
  hash,
  source,
  files,
  sessionRef,
  onCustom,
}: {
  /**
   * The history entry React Router rendered this editor for: its key (historyKey), and its
   * fragment. The browser can be on a later entry by the time the editor mounts (a navigation
   * waiting for its data): the editor is still this entry's.
   */
  readonly entryKey: string | undefined;
  readonly hash: string;
  readonly source: string;
  readonly files: ReadonlyArray<GeneratedFile>;
  /** The page's one compile session, which this editor takes over on mount (see Compile). */
  readonly sessionRef: RefObject<CompileSession | undefined>;
  /** Whether the editor holds the reader's code, not the example's: then no example is current. */
  readonly onCustom: (custom: boolean) => void;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  /** Whether this editor has compiled yet: its first focus compiles. */
  const started = useRef(false);
  /** When the reader last typed, for the live region (performance.now()). */
  const typedAt = useRef(Number.NEGATIVE_INFINITY);
  const debounce = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** The pending write of the code to the address, and the address it was scheduled from. */
  const saveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pendingFrom = useRef<string | undefined>(undefined);
  /** The history entry this editor writes to (historyKey). */
  const entry = useRef<string | undefined>(undefined);
  const escaped = useRef(false);
  const hydrated = useHydrated();
  const [status, setStatus] = useState<Status>({ kind: "example" });
  /**
   * What the live region says. A compile typing started (its compiling and compiled states) is
   * said ANNOUNCE_AFTER_TYPING_MS after the last keystroke, on a timer a new keystroke cancels;
   * every other status (loading, a load failure, a timeout, a link's compile, the example, the
   * first focus, the option, Retry) is said at once, on a timer no keystroke touches.
   */
  const [announced, setAnnounced] = useState(() => statusText({ kind: "example" }));
  const typingTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const nowTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** Whether the latest compile was started by typing (the input's debounce). */
  const typedCompile = useRef(false);
  useEffect(() => {
    clearTimeout(typingTimer.current);
    clearTimeout(nowTimer.current);
    const say = () => {
      setAnnounced(statusText(status));
    };
    if (typedCompile.current && (status.kind === "compiling" || status.kind === "compiled")) {
      const wait = typedAt.current + ANNOUNCE_AFTER_TYPING_MS - performance.now();
      typingTimer.current = setTimeout(say, Math.max(0, wait));
    } else {
      nowTimer.current = setTimeout(say, 0);
    }
  }, [status]);
  const [shown, setShown] = useState<Shown>({ kind: "files", files });
  /** The option (P6): state for the controls, a ref for the compiles and writes it drives. */
  const [fields, setFieldsState] = useState<Fields>(DEFAULT_FIELDS);
  const fieldsRef = useRef<Fields>(DEFAULT_FIELDS);
  const setFields = (value: Fields) => {
    fieldsRef.current = value;
    setFieldsState(value);
  };
  /** The length of the code's link, when it is long; measured as the address takes the code. */
  const [longLink, setLongLink] = useState<number | undefined>(undefined);
  const measureLink = (source: string) => {
    setLongLink(
      longLinkChars(new URL(codeHref(source, fieldsRef.current), window.location.href).href),
    );
  };

  // The session is the page's: it outlives this editor (see Compile). This editor's timers end
  // with it, before the next editor's layout effect takes the session (a layout cleanup runs
  // first; a passive one could run after, and its pending compile reach the new editor).
  useLayoutEffect(
    () => () => {
      clearTimeout(debounce.current);
      clearTimeout(saveTimer.current);
      clearTimeout(typingTimer.current);
      clearTimeout(nowTimer.current);
    },
    [],
  );

  /** Drops the pending write, if any. */
  const cancelSave = () => {
    clearTimeout(saveTimer.current);
    pendingFrom.current = undefined;
  };

  /**
   * Writes the editor's text to the address, if it is still on the entry it was mounted on and,
   * for a write scheduled `from` an address, still at that address (a fragment change can come
   * in before its hashchange event).
   */
  const save = (from?: string) => {
    cancelSave();
    if (
      field.current === null ||
      historyKey() !== entry.current ||
      (from !== undefined && window.location.href !== from)
    ) {
      return;
    }
    saveToAddress(field.current.value, fieldsRef.current);
    measureLink(field.current.value);
  };

  const onState = (state: SessionState) => {
    setStatus(state);
    // The message says the code is kept in the address: a write still pending lands now.
    if (state.kind === "unavailable" && pendingFrom.current !== undefined) {
      save(pendingFrom.current);
    }
    if (state.kind === "compiled") {
      setShown(
        state.result._tag === "Compiled"
          ? { kind: "files", files: state.result.files }
          : { kind: "errors", message: state.result.message },
      );
    }
  };

  /** The page's session, made on first use (the worker's file downloads only when it starts). */
  const sessionOf = (): CompileSession => (sessionRef.current ??= new CompileSession(onState));

  /**
   * Takes the page's session for this editor: its waiting source is dropped, and its states come
   * here. One with a compile in flight is stopped instead (its answer is not this code's).
   */
  const takeSession = () => {
    if (sessionRef.current !== undefined && !sessionRef.current.handOver(onState)) {
      sessionRef.current = undefined;
    }
  };

  /** Compiles what the editor holds; `typed`: the input's debounce started it. */
  const compile = (typed: boolean) => {
    // A timer that outlived this editor: its field is gone, and the session is another's now.
    if (field.current === null) {
      return;
    }
    typedCompile.current = typed;
    started.current = true;
    sessionOf().compile(field.current?.value ?? "", fieldsConfig(fieldsRef.current));
  };
  /** A compile nothing typed: the first focus, a link, the option, Retry. */
  const compileNow = () => {
    compile(false);
  };

  /**
   * Takes the code a link holds (`#code=…`) in `hash`, if any: the entry's on mount, and a new
   * one's in the same tab. Any new fragment is a new history entry, so a write still pending for
   * the last one is dropped.
   */
  const takeFragment = (fragmentHash: string) => {
    cancelSave();
    const fragment = fragmentCode(fragmentHash);
    if (fragment.kind === "none") {
      return;
    }
    clearTimeout(debounce.current);
    // A compile of the code being replaced ends, its deadline with it, and its worker; an idle
    // worker stays, for the new code (or, after a broken link, the next use).
    takeSession();
    if (fragment.kind === "broken") {
      started.current = false;
      // The example, as the message says, whatever the editor held.
      if (field.current !== null) {
        field.current.value = source;
      }
      setShown({ kind: "files", files });
      setStatus({ kind: "broken-link" });
      setFields(DEFAULT_FIELDS);
      setLongLink(undefined);
      onCustom(false);
      return;
    }
    if (field.current !== null) {
      field.current.value = fragment.source;
    }
    setFields(fragment.fields);
    // As the field holds it (its line endings normalized), as Copy link would copy it.
    measureLink(field.current?.value ?? fragment.source);
    setShown({ kind: "none" });
    onCustom(true);
    compileNow();
  };

  // Before the first paint after mounting: the link's code replaces the example, then the
  // document's mark goes (the state set here renders before the browser paints).
  useLayoutEffect(() => {
    entry.current = entryKey;
    takeSession();
    // oxlint-disable-next-line react/set-state-in-effect -- the fragment is outside React's markup, and the server never sees it: its code can only come in after mounting, before the paint.
    takeFragment(hash);
    delete document.documentElement.dataset[COMPILE_PENDING];
    // A new fragment in the same tab (a pasted link), when React Router keeps this editor: one on
    // an entry with this editor's key. A hashchange can also land on an entry with another key, a
    // new one or one it restores (Back from a fragment): React Router renders that entry's own
    // editor next, and this one is leaving. It keeps its own key, so nothing typed in it from now
    // on reaches the address or the worker the new editor takes: its debounce compiles only on
    // its own entry, and waits until then (the reader comes back first) or until React replaces
    // it (its cleanup clears the timer).
    const onHashChange = () => {
      if (historyKey() === entry.current) {
        takeFragment(window.location.hash);
      }
    };
    window.addEventListener("hashchange", onHashChange);
    return () => {
      window.removeEventListener("hashchange", onHashChange);
    };
    // Mount only: the entry it was rendered for is its own for good.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const copyLink = (event: MouseEvent<HTMLButtonElement>) => {
    const text = field.current?.value ?? "";
    save();
    measureLink(text);
    onCustom(true);
    // The link to the text itself: the address may lag when Safari refuses a write.
    void copyText(
      new URL(codeHref(text, fieldsRef.current), window.location.href).href,
      event.currentTarget,
      "Copy link",
    );
  };

  /** A new choice counts as an edit: it compiles at once, and the address takes it with the code. */
  const onFields = (value: Fields) => {
    setFields(value);
    sessionRef.current?.edited();
    clearTimeout(debounce.current);
    compileNow();
    save();
    onCustom(true);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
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

  return (
    <div className="playground compile">
      <div className="playground-editor">
        <div className="playground-field">
          <label htmlFor="compile-source" className="playground-label">
            models.ts
          </label>
          <textarea
            id="compile-source"
            ref={field}
            name="source"
            className="playground-code playground-query"
            defaultValue={source}
            rows={22}
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            autoCorrect="off"
            wrap="off"
            aria-describedby="compile-keys"
            onKeyDown={onKeyDown}
            onFocus={() => {
              // The first focus starts the worker (or takes the page's), which then compiles what
              // the editor holds.
              if (!started.current) {
                compileNow();
              }
            }}
            onInput={() => {
              typedAt.current = performance.now();
              // A typed compile is said once typing stops: none still pending is said now.
              clearTimeout(typingTimer.current);
              sessionRef.current?.edited();
              clearTimeout(debounce.current);
              // A navigation can leave this editor's history entry (an example picked) while
              // the editor is still mounted, until React renders the new one, which can take
              // longer than the debounce: the debounce sends nothing once its entry is left. It
              // waits another frame, until React replaces this editor (whose cleanup clears the
              // timer) or the reader comes back first (Back), and then compiles. (A compile sent
              // before, still queued or in flight, the new editor's handover drops or stops.)
              const typed = () => {
                if (historyKey() !== entry.current) {
                  debounce.current = setTimeout(typed, COMPILE_DEBOUNCE_MS);
                  return;
                }
                compile(true);
              };
              debounce.current = setTimeout(typed, COMPILE_DEBOUNCE_MS);
              cancelSave();
              const from = window.location.href;
              pendingFrom.current = from;
              saveTimer.current = setTimeout(() => {
                save(from);
              }, SAVE_DEBOUNCE_MS);
              onCustom(true);
            }}
          />
          <p id="compile-keys" className="playground-help">
            Tab indents; Esc, then Tab, leaves the editor. Each edit compiles as you type.
          </p>
        </div>
        {/* Disabled until the page runs: without JavaScript nothing compiles. */}
        <fieldset className="compile-options" disabled={!hydrated}>
          <legend className="playground-label">Fields are</legend>
          {FIELDS.map((value) => (
            <label key={value} className="compile-option">
              <input
                type="radio"
                name="fields"
                value={value}
                checked={fields === value}
                onChange={() => {
                  onFields(value);
                }}
              />
              {FIELDS_LABELS[value]}
            </label>
          ))}
        </fieldset>
        <noscript>
          <p className="playground-noscript">
            Compiling needs JavaScript. The files shown are the ones the Gratos CLI generates for
            this example.
          </p>
        </noscript>
      </div>
      <section className="playground-output" aria-labelledby="compile-output-title">
        <div className="compile-output-head">
          <h2 id="compile-output-title" className="playground-label">
            Output
          </h2>
          {hydrated ? (
            <button
              type="button"
              className="code-copy"
              aria-describedby={longLink === undefined ? undefined : "compile-long-link"}
              onClick={copyLink}
            >
              Copy link
            </button>
          ) : null}
        </div>
        {longLink === undefined ? null : (
          <p id="compile-long-link" className="playground-help" data-testid="compile-long-link">
            This link is {longLink.toLocaleString("en-US")} characters long. Some apps cut or refuse
            a link longer than {LONG_LINK_CHARS.toLocaleString("en-US")} characters: to share this
            code, you can paste the code itself.
          </p>
        )}
        {/* What a screen reader hears: the status, once typing has stopped. */}
        <p className="visually-hidden" role="status" data-testid="compile-announced">
          {announced}
        </p>
        {/* The status as it is, with the compile's round trip (data-ms) for the speed test. */}
        <p
          className="playground-status"
          data-state={status.kind === "compiled" ? status.result._tag : status.kind}
          data-ms={status.kind === "compiled" ? String(Math.round(status.ms)) : undefined}
          data-testid="compile-status"
        >
          {statusText(status)}{" "}
          {status.kind === "unavailable" ? (
            <button type="button" className="button compile-retry" onClick={compileNow}>
              Retry
            </button>
          ) : null}
        </p>
        <Output shown={shown} />
      </section>
    </div>
  );
}

export default function Compile() {
  const [params] = useSearchParams();
  const { key, hash } = useLocation();
  const example = compileExample(params.get("example"));
  // The location whose editor holds the reader's code: no example is current there.
  const [customKey, setCustomKey] = useState<string | undefined>(undefined);
  const custom = customKey === key;
  // One worker for the page's editors, ended when the reader leaves /compile.
  const sessionRef = useRef<CompileSession | undefined>(undefined);
  useEffect(
    () => () => {
      sessionRef.current?.stop();
      sessionRef.current = undefined;
    },
    [],
  );
  return (
    <main className="playground-page" id="content" tabIndex={-1}>
      <title>Compile · Gratos</title>
      <header className="playground-intro">
        <p className="eyebrow">Compile</p>
        <h1>Compile models</h1>
        <p className="playground-lede">
          Write models with Gratos&apos; docblock tags, and see the schema Gratos generates for
          them. It compiles in your browser, with Gratos on TypeScript 5.9.2: your code never leaves
          this page. The CLI runs on TypeScript 7, which has no browser build yet; Gratos generates
          the same files on both, as every docs sample is checked to. TypeScript&apos;s own type
          errors are not reported, as with the CLI&apos;s defaults; see{" "}
          <Link to="/docs/getting-started">Getting started</Link> to set up a project.
        </p>
        <nav className="playground-examples" aria-label="Examples">
          <span className="playground-examples-title">Examples</span>
          {COMPILE_EXAMPLES.map((item) => (
            <Link
              key={item.name}
              to={compileHref(item.name)}
              aria-current={!custom && item.name === example.name ? "page" : undefined}
            >
              {item.label}
            </Link>
          ))}
        </nav>
      </header>
      {/* A new address (an example) opens a new editor, with that example's files. */}
      <Editor
        key={key}
        // React Router's key for an entry without one (historyKey reads undefined there).
        entryKey={key === "default" ? undefined : key}
        hash={hash}
        source={example.source}
        files={example.files}
        sessionRef={sessionRef}
        onCustom={(holdsCode) => {
          setCustomKey(holdsCode ? key : undefined);
        }}
      />
    </main>
  );
}
