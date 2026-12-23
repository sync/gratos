import type { GratosSchema } from "gratos";
import { changelog as queryChangelogResolver } from "./../schema/ChangelogEntry.ts";
import { navigation as queryNavigationResolver } from "./../schema/NavSection.ts";
import { node as queryNodeResolver } from "./../schema/Node.ts";
import { page as queryPageResolver, pages as queryPagesResolver } from "./../schema/Page.ts";
import { search as querySearchResolver, searchStages as subscriptionSearchResolver } from "./../schema/Search.ts";
export function getSchema(): GratosSchema {
    return {
        typeDefs: `"""
Indicates that a position is semantically non null: it is only null if there is a matching error in the \`errors\` array.
In all other cases, the position is non-null.

Tools doing code generation may use this information to generate the position as non-null if field errors are handled out of band:

\`\`\`graphql
type User {
    # email is semantically non-null and can be generated as non-null by error-handling clients.
    email: String @semanticNonNull
}
\`\`\`

The \`levels\` argument indicates what levels are semantically non null in case of lists:

\`\`\`graphql
type User {
    # friends is semantically non null
    friends: [User] @semanticNonNull # same as @semanticNonNull(levels: [0])

    # every friends[k] is semantically non null
    friends: [User] @semanticNonNull(levels: [1])

    # friends as well as every friends[k] is semantically non null
    friends: [User] @semanticNonNull(levels: [0, 1])
}
\`\`\`

\`levels\` are zero indexed.
Passing a negative level or a level greater than the list dimension is an error.
"""
directive @semanticNonNull(levels: [Int] = [0]) on FIELD_DEFINITION

"""The stages of a search, in the order Subscription.search sends them."""
enum SearchStage {
  FULL_TEXT
  RANKED
  TITLES
}

"""An object with a global id."""
interface Node {
  """
  The record's global id, the same for every query that reaches it. Non-null, as the Global
  Object Identification spec requires.
  """
  id: ID!
}

"""One release of one package."""
type ChangelogEntry implements Node {
  """Its notes, as HTML."""
  html: String @semanticNonNull
  id: ID!
  """The package: gratos or gratos-server."""
  package: String @semanticNonNull
  version: String @semanticNonNull
}

"""
A page of a list, in the shape of Relay's connection spec. It holds at most 50 items: \`first\`
above 50, or no \`first\`, gets 50.
"""
type ChangelogEntryConnection {
  edges: [ChangelogEntryEdge!] @semanticNonNull
  pageInfo: PageInfo!
}

"""One item of a connection, and where it is."""
type ChangelogEntryEdge {
  """Pass it as \`after\` to get the items after this one."""
  cursor: String @semanticNonNull
  node: ChangelogEntry @semanticNonNull
}

"""TypeScript, and the GraphQL schema Gratos generates from it."""
type CodeSample implements Node {
  """The TypeScript file, from the repository's root."""
  file: String @semanticNonNull
  id: ID!
  """The GraphQL schema the gratos CLI generates."""
  sdl: String @semanticNonNull
  """The generated schema's file, from the repository's root."""
  sdlFile: String @semanticNonNull
  """The GraphQL schema, highlighted."""
  sdlHtml: String @semanticNonNull
  """The TypeScript source."""
  typescript: String @semanticNonNull
  """The TypeScript source, highlighted."""
  typescriptHtml: String @semanticNonNull
}

"""An h2 or h3 of a page."""
type Heading implements Node {
  """The id of its element: the page's URL plus \`#anchor\` links to it."""
  anchor: String @semanticNonNull
  """2 for an h2, 3 for an h3."""
  depth: Int @semanticNonNull
  id: ID!
  """The page it is on."""
  page: Page @semanticNonNull
  """Its text."""
  text: String @semanticNonNull
}

"""A group of pages in the sidebar."""
type NavSection implements Node {
  id: ID!
  """Its pages, in order."""
  pages(after: String, first: Int): PageConnection @semanticNonNull
  slug: String @semanticNonNull
  title: String @semanticNonNull
}

"""A page of the documentation."""
type Page implements Node {
  """Its first paragraph, as text."""
  description: String @semanticNonNull
  """Its h2 and h3 headings, in order: the page's "On this page"."""
  headings: [Heading!] @semanticNonNull
  """Its body as HTML, every code block highlighted (its h1 is the title)."""
  html: String @semanticNonNull
  id: ID!
  """The page after it in the sidebar; null for the last."""
  next: Page
  """The page before it in the sidebar; null for the first."""
  previous: Page
  """The other pages, most related first."""
  related(after: String, first: Int): PageConnection @semanticNonNull
  """The code samples it shows, in order."""
  samples: [CodeSample!] @semanticNonNull
  """The sidebar section it belongs to."""
  section: NavSection @semanticNonNull
  """Its URL segment, under /docs/."""
  slug: String @semanticNonNull
  title: String @semanticNonNull
}

"""
A page of a list, in the shape of Relay's connection spec. It holds at most 50 items: \`first\`
above 50, or no \`first\`, gets 50.
"""
type PageConnection {
  edges: [PageEdge!] @semanticNonNull
  pageInfo: PageInfo!
}

"""One item of a connection, and where it is."""
type PageEdge {
  """Pass it as \`after\` to get the items after this one."""
  cursor: String @semanticNonNull
  node: Page @semanticNonNull
}

"""Where a connection's page sits in its list."""
type PageInfo {
  endCursor: String
  hasNextPage: Boolean!
  hasPreviousPage: Boolean!
  startCursor: String
}

type Query {
  """Every release of both packages, newest first."""
  changelog(after: String, first: Int): ChangelogEntryConnection @semanticNonNull
  """The sidebar's sections, in order."""
  navigation: [NavSection!] @semanticNonNull
  """Any record, by its global id."""
  node(id: ID!): Node @semanticNonNull
  """One page, by its slug; null when there is none."""
  page(slug: String!): Page
  """Every page, in sidebar order."""
  pages(after: String, first: Int): PageConnection @semanticNonNull
  """
  Searches the documentation: the ranked matches, with snippets (Subscription.search's last
  stage).
  """
  search(query: String!): SearchResults @semanticNonNull
}

"""
A page, or a section of a page under its heading, that matches a search.
"""
type SearchHit {
  """The title of the page it is on."""
  pageTitle: String @semanticNonNull
  """The title of the page's sidebar section."""
  section: String @semanticNonNull
  """
  The text around the match, as HTML: escaped, with each term in <mark> and no other markup.
  Null before the ranked stage.
  """
  snippet: String
  """The heading's text, or the page's title."""
  title: String @semanticNonNull
  """Its URL: the page's, with the heading's anchor."""
  url: String @semanticNonNull
}

"""One stage of a search."""
type SearchResults {
  """Its hits, at most 50, best first."""
  hits: [SearchHit!] @semanticNonNull
  """
  The query, as it was sent, cut to its first 200 characters (the rest is never read).
  """
  query: String @semanticNonNull
  stage: SearchStage @semanticNonNull
}

type Subscription {
  """
  Searches the documentation in three stages, one event each: title matches at once, then
  full-text matches, then the ranked matches with snippets; then completes. A client that types
  replaces the subscription on each keystroke.
  """
  search(query: String!): SearchResults @semanticNonNull
}
`,
        fields: {
            "Heading.page": {
                resolve(source) {
                    return source.page();
                }
            },
            "NavSection.pages": {
                resolve(source, args) {
                    return source.pages(args.first, args.after);
                }
            },
            "Page.headings": {
                resolve(source) {
                    return source.headings();
                }
            },
            "Page.next": {
                resolve(source) {
                    return source.next();
                }
            },
            "Page.previous": {
                resolve(source) {
                    return source.previous();
                }
            },
            "Page.related": {
                resolve(source, args) {
                    return source.related(args.first, args.after);
                }
            },
            "Page.samples": {
                resolve(source) {
                    return source.samples();
                }
            },
            "Page.section": {
                resolve(source) {
                    return source.section();
                }
            },
            "Query.changelog": {
                resolve(_source, args) {
                    return queryChangelogResolver(args.first, args.after);
                }
            },
            "Query.navigation": {
                resolve() {
                    return queryNavigationResolver();
                }
            },
            "Query.node": {
                resolve(_source, args) {
                    return queryNodeResolver(args.id);
                }
            },
            "Query.page": {
                resolve(_source, args) {
                    return queryPageResolver(args.slug);
                }
            },
            "Query.pages": {
                resolve(_source, args) {
                    return queryPagesResolver(args.first, args.after);
                }
            },
            "Query.search": {
                resolve(_source, args) {
                    return querySearchResolver(args.query);
                }
            },
            "Subscription.search": {
                subscribe(_source, args) {
                    return subscriptionSearchResolver(args.query);
                },
                resolve(payload) {
                    return payload;
                }
            }
        }
    };
}
