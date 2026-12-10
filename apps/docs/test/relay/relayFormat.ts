// Test-only Relay documents for Relay's own payloads (docs/plan.html R1, test/relayPayloads.test.ts),
// compiled by relay.test.config.json into src/generated/relay-test/ (`pnpm relay`), never persisted.
// replayedQuery reads the page's readingTime both at once and in a deferred fragment: on a schema
// whose readingTime fails (a field error), the fragment's payload resends its null, and must
// resend its error with it, or Relay clears the error it stored. inParentQuery defers a fragment
// whose every field its parent already selects, which graphql 17 never announces.
import { graphql } from "relay-runtime";

export const replayedQuery = graphql`
  query replayedQuery {
    fixturePage(slug: "relay") {
      readingTime @catch(to: RESULT)
      ...replayed_time @defer
    }
  }
`;

export const replayedTime = graphql`
  fragment replayed_time on FixturePage {
    readingTime @catch(to: RESULT)
    title
  }
`;

export const inParentQuery = graphql`
  query inParentQuery {
    fixturePage(slug: "relay") {
      title
      ...inParent_title @defer
    }
  }
`;

export const inParentTitle = graphql`
  fragment inParent_title on FixturePage {
    title
  }
`;
