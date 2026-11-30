// Test-only Relay documents, compiled by relay.test.config.json into src/generated/relay-test/ (`pnpm
// relay`), never persisted and never served by the app. nullItemQuery streams the sections of a
// page that has three: test/convertV02.test.ts records it on a schema whose list items are
// nullable and whose second section's heading is non-null and fails (nullItemSchema), so the
// server streams an object, a null item with its field error, and another object.
import { graphql } from "relay-runtime";

export const nullItemQuery = graphql`
  query nullItemQuery {
    fixturePage(slug: "getting-started") {
      sections @stream(initialCount: 0, label: "sections") {
        heading
        text
      }
    }
  }
`;
