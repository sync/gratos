// Test-only Relay documents, compiled by relay.test.config.json into src/generated/relay-test/ (`pnpm
// relay`), never persisted and never served by the app. siblingsQuery defers two sibling fragments
// at the root that read the same nested object (the page): test/convertV02.test.ts records it on a
// schema whose Page.readingTime is non-null and fails, so that one fragment fails at a leaf of the
// page while its sibling fills the page's body.
import { graphql } from "relay-runtime";

export const siblingsQuery = graphql`
  query siblingsQuery {
    ...siblings_readingTime @defer
    ...siblings_body @defer
  }
`;

export const siblingsReadingTime = graphql`
  fragment siblings_readingTime on Query {
    fixturePage(slug: "relay") {
      readingTime @catch(to: RESULT)
    }
  }
`;

export const siblingsBody = graphql`
  fragment siblings_body on Query {
    fixturePage(slug: "relay") {
      body
    }
  }
`;
