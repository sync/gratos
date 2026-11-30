// Test-only Relay documents, compiled by relay.test.config.json into src/generated/relay-test/ (`pnpm
// relay`), never persisted and never served by the app (test/support/fixtures.ts gives the tests an
// id for it). fixtureQuery is D0's page query, on the converter's fixture types: the reading time
// is deferred, the sections are streamed, and each section's detail is deferred inside the
// stream. The deferred fields are read with @catch: when a deferred fragment fails, the converter
// (app/relay/convertV02.ts) gives Relay its errors as field errors, and a component reads the
// failure instead of an empty value. The converter's recordings (test/support/record.ts) and its
// Relay tests run it.
import { graphql } from "relay-runtime";

export const fixtureQuery = graphql`
  query fixtureQuery($slug: String!) {
    fixturePage(slug: $slug) {
      id
      title
      body
      ...fixture_readingTime @defer
      sections @stream(initialCount: 0) {
        heading
        text
        ...fixture_sectionDetail @defer
      }
    }
  }
`;

export const fixtureReadingTime = graphql`
  fragment fixture_readingTime on FixturePage {
    readingTime @catch(to: RESULT)
  }
`;

export const fixtureSectionDetail = graphql`
  fragment fixture_sectionDetail on FixtureSection {
    detail @catch(to: RESULT)
  }
`;
