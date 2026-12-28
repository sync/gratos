// The ⌘K palette (docs/plan.html D6), in the header's search slot: a link to /search with its shortcut
// (⌘K on macOS, Ctrl K elsewhere; the inline platform script (app/components/shell.tsx) picks which one shows),
// opened by ⌘K, Ctrl K or `/`, and a modal dialog that searches as you type over
// Subscription.search.
//
// - The dialog is the combobox pattern: the input is a combobox that controls a listbox, and the
//   active option is its aria-activedescendant. Arrow keys move through the options (wrapping),
//   Home and End go to the first and the last, Enter opens the active one, Escape closes.
// - Each keystroke replaces the subscription (app/search/session.ts): the previous one is
//   unsubscribed, which aborts its request, before the next one starts, and a result of a replaced
//   search is dropped. Results render by stage: title matches, then full text, then ranked with
//   snippets; the stage bar shows which have arrived.
// - With an empty query it shows the recent searches (app/search/recent.ts), with Clear.
// - "See all N results" opens /search?q=…, the page that works without JavaScript. It sits in the
//   footer, always in view while there are hits, and stays the listbox's last option (aria-owns).
//   N is /search's count: with the title matches alone, it is "See all results".
// - Below 36rem the dialog is full-screen.
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { graphql, useRelayEnvironment } from "react-relay";
import { useNavigate } from "react-router";
import { createOperationDescriptor, createReaderSelector, getRequest } from "relay-runtime";
import type { Environment, Subscription } from "relay-runtime";

import type { searchPaletteSubscription } from "../../src/generated/relay/searchPaletteSubscription.graphql.ts";
import { capQuery } from "../../src/services/searchQuery.ts";
import { addRecent, clearRecent, readRecent } from "../search/recent.ts";
import { Marked } from "./marked.tsx";
import {
  createSearchSession,
  HIT_LIMIT,
  hitPath,
  IDLE,
  resultCount,
  STAGES,
} from "../search/session.ts";
import type { Hit, SearchSession, SearchState, Stage, StartSearch } from "../search/session.ts";

const subscription = graphql`
  subscription searchPaletteSubscription($query: String!) {
    search(query: $query) {
      query
      stage
      hits {
        title
        pageTitle
        section
        url
        snippet
      }
    }
  }
`;

/** How many hits the palette lists; "See all results" has them all. */
export const PALETTE_HITS = 8;

const STAGE_NAMES: Readonly<Record<Stage, string>> = {
  TITLES: "Titles",
  FULL_TEXT: "Full text",
  RANKED: "Ranked",
};

const isStage = (value: unknown): value is Stage =>
  typeof value === "string" && (STAGES as ReadonlyArray<string>).includes(value);

/** Whether `data`, read from the store for the subscription's operation, is its response. */
const isResponse = (data: unknown): data is searchPaletteSubscription["response"] =>
  typeof data === "object" && data !== null && "search" in data;

/** The URL of the search page for `query` (a lone surrogate in it is read as U+FFFD). */
export const searchHref = (query: string): string =>
  `/search?q=${encodeURIComponent(capQuery(query.trim()).trim().toWellFormed())}`;

/**
 * Subscription.search over `environment`'s network: the palette's StartSearch. A payload with
 * errors, or with no search (Subscription.search always answers one), fails the search: an
 * execution error is never "0 results".
 */
const startOver =
  (environment: Environment): StartSearch =>
  (query, observer) => {
    const operation = createOperationDescriptor(getRequest(subscription), { query });
    let failed = false;
    let running: Subscription | undefined;
    const fail = (error: Error) => {
      failed = true;
      running?.unsubscribe();
      observer.error(error);
    };
    environment.execute({ operation }).subscribe({
      start: (started) => {
        running = started;
      },
      next: (response) => {
        if (failed) {
          return;
        }
        const payloads = [response].flat();
        const errors = payloads.some(
          (payload) => "errors" in payload && (payload.errors?.length ?? 0) > 0,
        );
        // Relay stores each payload of a subscription under its own root, as requestSubscription
        // reads it.
        const root: unknown = payloads[0]?.extensions?.["__relay_subscription_root_id"];
        const { fragment } = operation;
        const data = environment.lookup(
          typeof root === "string"
            ? createReaderSelector(fragment.node, root, fragment.variables, fragment.owner)
            : fragment,
        ).data;
        const search = isResponse(data) ? data.search : null;
        if (errors || search === null || search === undefined) {
          fail(new Error("The search failed."));
          return;
        }
        if (!isStage(search.stage)) {
          return;
        }
        const hits: Array<Hit> = [];
        for (const hit of search.hits ?? []) {
          if (hit !== null && typeof hit.title === "string" && typeof hit.url === "string") {
            hits.push({
              title: hit.title,
              pageTitle: hit.pageTitle ?? hit.title,
              section: hit.section ?? "",
              url: hit.url,
              snippet: hit.snippet ?? null,
            });
          }
        }
        observer.next({ query: search.query ?? query, stage: search.stage, hits });
      },
      complete: () => {
        if (!failed) {
          observer.complete();
        }
      },
      error: (error: Error) => {
        if (!failed) {
          observer.error(error);
        }
      },
    });
    return () => {
      running?.unsubscribe();
    };
  };

/**
 * The inline script for <head>: marks the root `data-platform="mac"` on Apple platforms, so the
 * search button shows ⌘K there and Ctrl K elsewhere, from the first paint and with nothing for
 * hydration to disagree with.
 */
export const platformScript = `try{if(/Mac|iPhone|iPad|iPod/.test(navigator.platform||navigator.userAgent)){document.documentElement.dataset.platform="mac"}}catch(e){}`;

/** Whether `target` takes typing: `/` there is a character, not the shortcut. */
const isEditable = (target: EventTarget | null): boolean => {
  if (target === null || !("tagName" in target) || typeof target.tagName !== "string") {
    return false;
  }
  return (
    ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) ||
    ("isContentEditable" in target && target.isContentEditable === true)
  );
};

function SearchIcon({ size = 16 }: { readonly size?: number }) {
  return (
    <svg
      viewBox="0 0 20 20"
      width={size}
      height={size}
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
    >
      <circle cx="8.75" cy="8.75" r="5.25" />
      <path d="m12.75 12.75 4 4" />
    </svg>
  );
}

/** A hit's glyph, in the row's left gutter: a page, or "#" for a section of one. */
function HitGlyph({ section }: { readonly section: boolean }) {
  return (
    <svg
      className="search-hit-glyph"
      viewBox="0 0 20 20"
      width="16"
      height="16"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {section ? (
        <path d="M8 3.5 6.5 16.5M13.5 3.5 12 16.5M4 7.5h12.5M3.5 12.5H16" />
      ) : (
        <path d="M5.25 2.75h6.5l3.5 3.5v11h-10ZM11.5 2.75v3.75h3.75M8 10.25h4.5M8 13.25h4.5" />
      )}
    </svg>
  );
}

/** The shortcut's hint: both kinds are rendered, and the platform script shows one. */
function ShortcutHint() {
  return (
    <span className="search-shortcut" aria-hidden="true">
      <kbd className="kbd-mac">⌘K</kbd>
      <kbd className="kbd-other">Ctrl K</kbd>
    </span>
  );
}

/** An entry of the listbox: a hit, a recent search, or "See all results". */
type Option =
  | { readonly kind: "hit"; readonly key: string; readonly hit: Hit }
  | { readonly kind: "recent"; readonly key: string; readonly query: string }
  | { readonly kind: "all"; readonly key: string; readonly query: string };

/** The stage bar's count: "8 of 23" when the palette lists fewer hits than the stage holds. */
export const shownCount = (count: number): string =>
  count > PALETTE_HITS
    ? `${PALETTE_HITS} of ${count >= HIT_LIMIT ? `${HIT_LIMIT}+` : count}`
    : resultCount(count);

/**
 * The stages as progress: three steps joined by connectors, each filled once its event arrived,
 * the next one a hollow dot that pulses while it is awaited; once all three are in, the labels
 * fade.
 */
function StageBar({ state }: { readonly state: SearchState }) {
  const reached = state.results === null ? -1 : STAGES.indexOf(state.results.stage);
  const count = state.results?.hits.length ?? 0;
  return (
    <div className="search-progress" aria-hidden="true">
      <ol
        className="search-stages"
        data-complete={reached === STAGES.length - 1 ? "true" : undefined}
      >
        {STAGES.map((stage, index) => (
          <li
            key={stage}
            data-state={
              index <= reached
                ? "done"
                : index === reached + 1 && state.status === "searching"
                  ? "current"
                  : "pending"
            }
          >
            {STAGE_NAMES[stage]}
          </li>
        ))}
      </ol>
      {/* "0 results" only once the search is done: until then, it is still searching. A failed
          search counts nothing: its earlier stages' hits are partial. */}
      {state.results === null ||
      state.status === "failed" ||
      (count === 0 && state.status !== "done") ? null : (
        <span className="search-progress-count">{shownCount(count)}</span>
      )}
    </div>
  );
}

function SearchDialog({ onClose }: { readonly onClose: () => void }) {
  const environment = useRelayEnvironment();
  const navigate = useNavigate();
  const ids = useId();
  const listboxId = `${ids}-listbox`;
  const optionId = (index: number) => `${ids}-option-${index}`;
  const [state, setState] = useState<SearchState>(IDLE);
  const [recent, setRecent] = useState<ReadonlyArray<string>>(() => readRecent());
  const [activeKey, setActiveKey] = useState<string | undefined>(undefined);
  const session = useRef<SearchSession | undefined>(undefined);
  const field = useRef<HTMLInputElement>(null);

  const sessionFor = useCallback((): SearchSession => {
    session.current ??= createSearchSession(startOver(environment), setState);
    return session.current;
  }, [environment]);
  // Closing (or leaving) the dialog stops the search.
  useEffect(
    () => () => {
      session.current?.dispose();
    },
    [],
  );

  // The query as the session sends it: what the results, the status and "See all results" name.
  const trimmed = capQuery(state.query.trim()).trim();
  const options = useMemo((): ReadonlyArray<Option> => {
    if (trimmed === "") {
      return recent.map((query) => ({ kind: "recent", key: `recent:${query}`, query }));
    }
    // A failed search offers nothing: its earlier stages' hits, and their count, are partial.
    if (state.status === "failed") {
      return [];
    }
    const hits = (state.results?.hits ?? [])
      .slice(0, PALETTE_HITS)
      .map((hit): Option => ({ kind: "hit", key: `hit:${hit.url}`, hit }));
    // "See all results" only when there is something to see.
    return hits.length === 0 ? hits : [...hits, { kind: "all", key: "all", query: trimmed }];
  }, [trimmed, recent, state.results, state.status]);
  // The active option stays the same one as the stages reorder the hits, else the first.
  const activeIndex = Math.max(
    0,
    options.findIndex((option) => option.key === activeKey),
  );
  const active = options.length === 0 ? -1 : activeIndex;

  useEffect(() => {
    if (active >= 0) {
      document.getElementById(optionId(active))?.scrollIntoView({ block: "nearest" });
    }
    // optionId is derived from ids, which is stable.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [active, ids]);

  const search = (query: string) => {
    setActiveKey(undefined);
    sessionFor().search(query);
  };

  const choose = (option: Option) => {
    if (option.kind === "recent") {
      search(option.query);
      return;
    }
    setRecent(addRecent(trimmed));
    onClose();
    void navigate(option.kind === "hit" ? option.hit.url : searchHref(option.query));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // While an IME composes, these keys are the IME's (Enter confirms the composition): none of
    // them moves, opens or closes anything. Safari sends the confirming Enter with isComposing
    // false and keyCode 229.
    if (event.nativeEvent.isComposing || event.keyCode === 229) {
      return;
    }
    const move = (index: number) => {
      event.preventDefault();
      setActiveKey(options[index]?.key);
    };
    if (event.key === "ArrowDown" && options.length > 0) {
      move((active + 1) % options.length);
    } else if (event.key === "ArrowUp" && options.length > 0) {
      move((active - 1 + options.length) % options.length);
    } else if (event.key === "Home" && options.length > 0) {
      move(0);
    } else if (event.key === "End" && options.length > 0) {
      move(options.length - 1);
    } else if (event.key === "Enter") {
      event.preventDefault();
      const option = options[active];
      if (option !== undefined) {
        choose(option);
      } else if (trimmed !== "" && state.results === null) {
        // Before the first stage: the search page will have the results.
        choose({ kind: "all", key: "all", query: trimmed });
      }
    } else if (event.key === "Escape") {
      event.preventDefault();
      onClose();
    }
  };

  const hitCount = state.results?.hits.length ?? 0;
  // What a screen reader hears: what the palette says in words (Searching…, the count, the
  // failure), not each stage's hits as they arrive.
  const status =
    trimmed === ""
      ? ""
      : state.status === "done"
        ? `${resultCount(hitCount)} for ${trimmed}`
        : state.status === "failed"
          ? "The search failed."
          : hitCount === 0
            ? "Searching…"
            : "";
  // "See all results" sits in the footer, always in view, and stays the listbox's last option
  // (aria-owns): the arrows and End reach it.
  const allIndex = options.findIndex((option) => option.kind === "all");
  const all = options[allIndex];
  // Its number is the one /search shows: the full-text stage's (the ranked stage has the same
  // matches). The titles stage has fewer, so until the full text arrives, no number.
  const allCount =
    state.results === null || state.results.stage === "TITLES" ? null : resultCount(hitCount);

  /** What every option has: its id, its state, and its pointer handlers. */
  const optionProps = (option: Option, index: number) => ({
    id: optionId(index),
    role: "option",
    "aria-selected": index === active,
    "data-query": option.kind === "hit" ? state.results?.query : option.query,
    onMouseMove: () => {
      if (index !== active) {
        setActiveKey(option.key);
      }
    },
    // Keep the focus in the field.
    onMouseDown: (event: { preventDefault: () => void }) => {
      event.preventDefault();
    },
    onClick: () => {
      choose(option);
    },
  });

  return (
    <div className="search-panel" data-testid="search-panel">
      <div className="search-head">
        <div className="search-field">
          <SearchIcon size={18} />
          <input
            ref={field}
            // The dialog opens on this field.
            autoFocus
            type="text"
            role="combobox"
            aria-label="Search the documentation"
            aria-expanded={options.length > 0}
            aria-controls={listboxId}
            aria-autocomplete="list"
            aria-activedescendant={active >= 0 ? optionId(active) : undefined}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            enterKeyHint="search"
            placeholder="Search the docs"
            value={state.query}
            onChange={(event) => {
              search(event.currentTarget.value);
            }}
            onKeyDown={onKeyDown}
          />
          {state.query === "" ? null : (
            <button
              type="button"
              className="search-reset"
              aria-label="Clear search"
              // Keep the focus in the field.
              onMouseDown={(event) => {
                event.preventDefault();
              }}
              onClick={() => {
                search("");
                field.current?.focus();
              }}
            >
              <svg
                viewBox="0 0 20 20"
                width="16"
                height="16"
                aria-hidden="true"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
              >
                <path d="m5.5 5.5 9 9M14.5 5.5l-9 9" />
              </svg>
            </button>
          )}
          <button type="button" className="search-close" onClick={onClose}>
            <span className="search-close-esc" aria-hidden="true">
              Esc
            </span>
            <span className="search-close-cancel" aria-hidden="true">
              Cancel
            </span>
            <span className="visually-hidden">Close the search</span>
          </button>
        </div>
        {trimmed === "" ? null : <StageBar state={state} />}
      </div>
      <div className="search-body">
        {trimmed === "" ? (
          recent.length > 0 ? (
            <div className="search-group-header">
              <h2 className="search-group-title" id={`${ids}-recent`}>
                Recent searches
              </h2>
              <button
                type="button"
                className="search-clear"
                onClick={() => {
                  clearRecent();
                  setRecent([]);
                  // The button goes with the list: the focus goes back to the field.
                  field.current?.focus();
                }}
              >
                Clear
                <span className="visually-hidden"> the recent searches</span>
              </button>
            </div>
          ) : (
            <p className="search-hint">
              Titles first, then full text, then ranked snippets, as you type.
            </p>
          )
        ) : null}
        {trimmed !== "" && state.status === "failed" ? (
          <p className="search-empty search-failed">
            The search failed. Edit the query to try again.
          </p>
        ) : null}
        {trimmed !== "" && state.results !== null && hitCount === 0 && state.status === "done" ? (
          <p className="search-empty">
            No page matches <strong>{trimmed}</strong>.
          </p>
        ) : null}
        {trimmed !== "" && hitCount === 0 && state.status === "searching" ? (
          <p className="search-pending">Searching…</p>
        ) : null}
        <ul
          className="search-options"
          id={listboxId}
          role="listbox"
          aria-label={trimmed === "" ? "Recent searches" : `Results for ${trimmed}`}
          aria-owns={all === undefined ? undefined : optionId(allIndex)}
          data-query={state.results?.query ?? ""}
          data-stage={state.results?.stage ?? ""}
          hidden={options.length === 0}
        >
          {options.map((option, index) => {
            if (option.kind === "all") {
              return null;
            }
            if (option.kind === "recent") {
              return (
                <li
                  key={option.key}
                  {...optionProps(option, index)}
                  className="search-option search-option-recent"
                >
                  <svg
                    className="search-hit-glyph"
                    viewBox="0 0 20 20"
                    width="16"
                    height="16"
                    aria-hidden="true"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                  >
                    <circle cx="10" cy="10" r="6.75" />
                    <path d="M10 6.5V10l2.5 1.75" />
                  </svg>
                  <span className="search-recent">{option.query}</span>
                </li>
              );
            }
            const path = hitPath(option.hit);
            return (
              <li
                key={option.key}
                {...optionProps(option, index)}
                className="search-option search-option-hit"
              >
                <HitGlyph section={option.hit.url.includes("#")} />
                <span className="search-hit-text">
                  <span className="search-hit-title">
                    <Marked text={option.hit.title} query={trimmed} />
                  </span>
                  {/* No breadcrumb that only repeats the title. */}
                  {path === option.hit.title ? null : (
                    <span className="search-hit-path">{path}</span>
                  )}
                  {option.hit.snippet === null ? null : (
                    <span
                      className="search-hit-snippet"
                      // Escaped by the server (SearchIndex's snippetOf): text and <mark> only.
                      dangerouslySetInnerHTML={{ __html: option.hit.snippet }}
                    />
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      </div>
      <p className="visually-hidden" role="status" aria-live="polite">
        {status}
      </p>
      {/* The key hints only with options to move through: not while searching, with no match, or
          after a failure. */}
      {options.length === 0 ? null : (
        <footer className="search-footer" data-all={all === undefined ? undefined : "true"}>
          <span className="search-keys" aria-hidden="true">
            <span>
              <kbd>↑</kbd>
              <kbd>↓</kbd> to move
            </span>
            <span>
              <kbd>↵</kbd> to select
            </span>
          </span>
          {all === undefined ? null : (
            <div {...optionProps(all, allIndex)} className="search-option search-option-all">
              See all {allCount ?? "results"}
              <span className="visually-hidden"> for “{trimmed}”</span>
              <span aria-hidden="true">→</span>
            </div>
          )}
        </footer>
      )}
    </div>
  );
}

/** The header's search: the link, the shortcuts, and the dialog. */
export function SearchPalette() {
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const close = useCallback(() => {
    setOpen(false);
  }, []);

  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) {
        return;
      }
      const key = event.key.toLowerCase();
      if (key === "k" && (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey) {
        event.preventDefault();
        setOpen((previous) => !previous);
      } else if (
        event.key === "/" &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !isEditable(event.target)
      ) {
        event.preventDefault();
        setOpen(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  useEffect(() => {
    const element = dialog.current;
    if (element === null) {
      return;
    }
    if (open && !element.open) {
      element.showModal();
    } else if (!open && element.open) {
      element.close();
    }
  }, [open]);

  return (
    <>
      {/* A link to /search, so it works without JavaScript; hydrated, an ordinary activation (a
          primary click or Enter, with no modifier) opens the palette instead, and a modified
          click is left to the browser (/search in a new tab or window). */}
      <a
        href="/search"
        className="search-button"
        aria-haspopup="dialog"
        aria-keyshortcuts="Meta+K Control+K /"
        onClick={(event) => {
          if (
            event.defaultPrevented ||
            event.button !== 0 ||
            event.metaKey ||
            event.ctrlKey ||
            event.shiftKey ||
            event.altKey
          ) {
            return;
          }
          event.preventDefault();
          setOpen(true);
        }}
      >
        <SearchIcon />
        <span className="search-button-label">Search</span>
        <ShortcutHint />
      </a>
      <dialog
        ref={dialog}
        className="search-dialog"
        aria-label="Search the documentation"
        onClose={(event) => {
          // The close event is queued: by the time it fires, the palette may be open again.
          if (!event.currentTarget.open) {
            close();
          }
        }}
        onClick={(event) => {
          // A click on the backdrop (the dialog's own box) closes it.
          if (event.target === event.currentTarget) {
            close();
          }
        }}
      >
        {open ? <SearchDialog onClose={close} /> : null}
      </dialog>
    </>
  );
}
