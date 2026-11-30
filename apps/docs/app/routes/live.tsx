// A subscription over the server's SSE (app/relay/eventStream.ts): each tick renders as it
// arrives. Leaving the route unsubscribes, which aborts the request and closes the stream.
import { useMemo, useState } from "react";
import { graphql, useSubscription } from "react-relay";
import { useSearchParams } from "react-router";
import type { GraphQLSubscriptionConfig } from "relay-runtime";

import type { liveTickSubscription } from "../../src/generated/relay/liveTickSubscription.graphql.ts";

const subscription = graphql`
  subscription liveTickSubscription($count: Int!, $everyMs: Int!) {
    tick(count: $count, everyMs: $everyMs) {
      n
      of
    }
  }
`;

export default function Live() {
  const [search] = useSearchParams();
  const count = Number(search.get("count") ?? "20");
  const everyMs = Number(search.get("everyMs") ?? "500");
  // Keyed by the subscription's inputs, so new inputs start from no ticks and not done.
  return <Ticks key={`${count}:${everyMs}`} count={count} everyMs={everyMs} />;
}

function Ticks({ count, everyMs }: { readonly count: number; readonly everyMs: number }) {
  const [ticks, setTicks] = useState<ReadonlyArray<number>>([]);
  const [done, setDone] = useState(false);
  const config = useMemo(
    (): GraphQLSubscriptionConfig<liveTickSubscription> => ({
      subscription,
      variables: { count, everyMs },
      onNext: (response) => {
        const n = response?.tick?.n;
        if (typeof n === "number") {
          setTicks((previous) => [...previous, n]);
        }
      },
      onCompleted: () => {
        setDone(true);
      },
    }),
    [count, everyMs],
  );
  useSubscription(config);
  return (
    <main className="plain-page" id="content" tabIndex={-1}>
      <title>Live · Gratos</title>
      <p className="eyebrow">Demo: a subscription</p>
      <h1>Live</h1>
      <p className="plain-note">
        Ticks from a GraphQL subscription, over server-sent events. Leaving the page closes the
        connection.
      </p>
      <ol>
        {ticks.map((n) => (
          <li key={n} data-testid="tick">
            Tick {n}
          </li>
        ))}
      </ol>
      {done ? <p data-testid="ticks-done">Done.</p> : null}
    </main>
  );
}
