// Test-only Relay documents, compiled by relay.test.config.json into src/generated/relay-test/ (`pnpm
// relay`), never persisted and never served by the app. abstractQuery defers two sibling fragments
// at the root: abstract_readingTime reads the relay page through Query.node (the Node interface,
// an abstract type, so Relay needs its __typename), and abstract_body reads the same page by its
// slug. test/convertV02.test.ts records it on a schema whose Query.node and Page.readingTime are
// non-null and whose Page.readingTime fails at once (abstractFailureSchema): the first fragment
// fails above the node, which no earlier part has sent, and then its sibling fills the page's body.
import { graphql } from "relay-runtime";

export const abstractQuery = graphql`
  query abstractQuery {
    ...abstract_readingTime @defer
    ...abstract_body @defer
  }
`;

export const abstractReadingTime = graphql`
  fragment abstract_readingTime on Query {
    node(id: "Rml4dHVyZVBhZ2U6cmVsYXk") @catch(to: RESULT) {
      ... on FixturePage {
        readingTime
      }
    }
  }
`;

export const abstractBody = graphql`
  fragment abstract_body on Query {
    fixturePage(slug: "relay") {
      body
    }
  }
`;
