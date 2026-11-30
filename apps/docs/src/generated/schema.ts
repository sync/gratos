import { GraphQLSchema, GraphQLDirective, DirectiveLocation, GraphQLList, GraphQLInt, specifiedDirectives, GraphQLObjectType, GraphQLNonNull, GraphQLString, defaultFieldResolver, GraphQLID, GraphQLInterfaceType, GraphQLBoolean, GraphQLEnumType } from "graphql";
import { changelog as queryChangelogResolver } from "./../schema/ChangelogEntry.ts";
import { demoPage as queryDemoPageResolver } from "./../schema/Demo.ts";
import { navigation as queryNavigationResolver } from "./../schema/NavSection.ts";
import { node as queryNodeResolver } from "./../schema/Node.ts";
import { page as queryPageResolver, pages as queryPagesResolver } from "./../schema/Page.ts";
import { search as querySearchResolver, searchStages as subscriptionSearchResolver } from "./../schema/Search.ts";
import { tick as subscriptionTickResolver } from "./../schema/Tick.ts";
async function assertNonNull<T>(value: T | Promise<T>): Promise<T> {
    const awaited = await value;
    if (awaited == null)
        throw new Error("Cannot return null for semantically non-nullable field.");
    return awaited;
}
export function getSchema(): GraphQLSchema {
    const NodeType: GraphQLInterfaceType = new GraphQLInterfaceType({
        description: "An object with a global id.",
        name: "Node",
        fields() {
            return {
                id: {
                    description: "The record's global id, the same for every query that reaches it. Non-null, as the Global\nObject Identification spec requires.",
                    name: "id",
                    type: new GraphQLNonNull(GraphQLID)
                }
            };
        }
    });
    const ChangelogEntryType: GraphQLObjectType = new GraphQLObjectType({
        name: "ChangelogEntry",
        description: "One release of one package.",
        fields() {
            return {
                html: {
                    description: "Its notes, as HTML.",
                    name: "html",
                    type: GraphQLString,
                    resolve(source, args, context, info) {
                        return assertNonNull(defaultFieldResolver(source, args, context, info));
                    }
                },
                id: {
                    name: "id",
                    type: new GraphQLNonNull(GraphQLID)
                },
                package: {
                    description: "The package: gratos or gratos-server.",
                    name: "package",
                    type: GraphQLString,
                    resolve(source, args, context, info) {
                        return assertNonNull(defaultFieldResolver(source, args, context, info));
                    }
                },
                version: {
                    name: "version",
                    type: GraphQLString,
                    resolve(source, args, context, info) {
                        return assertNonNull(defaultFieldResolver(source, args, context, info));
                    }
                }
            };
        },
        interfaces() {
            return [NodeType];
        }
    });
    const ChangelogEntryEdgeType: GraphQLObjectType = new GraphQLObjectType({
        name: "ChangelogEntryEdge",
        description: "One item of a connection, and where it is.",
        fields() {
            return {
                cursor: {
                    description: "Pass it as `after` to get the items after this one.",
                    name: "cursor",
                    type: GraphQLString,
                    resolve(source, args, context, info) {
                        return assertNonNull(defaultFieldResolver(source, args, context, info));
                    }
                },
                node: {
                    name: "node",
                    type: ChangelogEntryType,
                    resolve(source, args, context, info) {
                        return assertNonNull(defaultFieldResolver(source, args, context, info));
                    }
                }
            };
        }
    });
    const PageInfoType: GraphQLObjectType = new GraphQLObjectType({
        name: "PageInfo",
        description: "Where a connection's page sits in its list.",
        fields() {
            return {
                endCursor: {
                    name: "endCursor",
                    type: GraphQLString
                },
                hasNextPage: {
                    name: "hasNextPage",
                    type: new GraphQLNonNull(GraphQLBoolean)
                },
                hasPreviousPage: {
                    name: "hasPreviousPage",
                    type: new GraphQLNonNull(GraphQLBoolean)
                },
                startCursor: {
                    name: "startCursor",
                    type: GraphQLString
                }
            };
        }
    });
    const ChangelogEntryConnectionType: GraphQLObjectType = new GraphQLObjectType({
        name: "ChangelogEntryConnection",
        description: "A page of a list, in the shape of Relay's connection spec.",
        fields() {
            return {
                edges: {
                    name: "edges",
                    type: new GraphQLList(new GraphQLNonNull(ChangelogEntryEdgeType)),
                    resolve(source, args, context, info) {
                        return assertNonNull(defaultFieldResolver(source, args, context, info));
                    }
                },
                pageInfo: {
                    name: "pageInfo",
                    type: new GraphQLNonNull(PageInfoType)
                }
            };
        }
    });
    const DemoSectionType: GraphQLObjectType = new GraphQLObjectType({
        name: "DemoSection",
        description: "One section of a demo page.",
        fields() {
            return {
                detail: {
                    description: "Where the section lives. Slow on purpose, to defer inside a streamed list: (index + 1)\ndetail steps.",
                    name: "detail",
                    type: GraphQLString,
                    extensions: {
                        gratos: {
                            semanticNonNull: true
                        }
                    },
                    resolve(source) {
                        return source.detail();
                    }
                },
                heading: {
                    name: "heading",
                    type: GraphQLString,
                    resolve(source, args, context, info) {
                        return assertNonNull(defaultFieldResolver(source, args, context, info));
                    }
                },
                text: {
                    description: "The section's text, (index + 1) steps after the list.",
                    name: "text",
                    type: GraphQLString,
                    extensions: {
                        gratos: {
                            semanticNonNull: true
                        }
                    },
                    resolve(source) {
                        return source.text();
                    }
                }
            };
        }
    });
    const DemoPageType: GraphQLObjectType = new GraphQLObjectType({
        name: "DemoPage",
        description: "A page of the incremental-delivery demo.",
        fields() {
            return {
                body: {
                    description: "Its text.",
                    name: "body",
                    type: GraphQLString,
                    resolve(source, args, context, info) {
                        return assertNonNull(defaultFieldResolver(source, args, context, info));
                    }
                },
                id: {
                    name: "id",
                    type: new GraphQLNonNull(GraphQLID)
                },
                readingTime: {
                    description: "How long the page takes to read. Slow on purpose, so that a query can defer it: it takes\n`delayMs` (default: the service's), at most 5 s.",
                    name: "readingTime",
                    type: GraphQLString,
                    args: {
                        delayMs: {
                            type: GraphQLInt
                        }
                    },
                    extensions: {
                        gratos: {
                            semanticNonNull: true
                        }
                    },
                    resolve(source, args) {
                        return source.readingTime(args.delayMs);
                    }
                },
                sections: {
                    description: "The page's sections, in order. Each one's text takes a step longer than the one before, so\na query that streams the list sees each item arrive on its own.",
                    name: "sections",
                    type: new GraphQLList(new GraphQLNonNull(DemoSectionType)),
                    resolve(source) {
                        return assertNonNull(source.sections());
                    }
                },
                slug: {
                    description: "Its URL segment, under /demo/.",
                    name: "slug",
                    type: GraphQLString,
                    resolve(source, args, context, info) {
                        return assertNonNull(defaultFieldResolver(source, args, context, info));
                    }
                },
                title: {
                    name: "title",
                    type: GraphQLString,
                    resolve(source, args, context, info) {
                        return assertNonNull(defaultFieldResolver(source, args, context, info));
                    }
                }
            };
        },
        interfaces() {
            return [NodeType];
        }
    });
    const HeadingType: GraphQLObjectType = new GraphQLObjectType({
        name: "Heading",
        description: "An h2 or h3 of a page.",
        fields() {
            return {
                anchor: {
                    description: "The id of its element: the page's URL plus `#anchor` links to it.",
                    name: "anchor",
                    type: GraphQLString,
                    resolve(source, args, context, info) {
                        return assertNonNull(defaultFieldResolver(source, args, context, info));
                    }
                },
                depth: {
                    description: "2 for an h2, 3 for an h3.",
                    name: "depth",
                    type: GraphQLInt,
                    resolve(source, args, context, info) {
                        return assertNonNull(defaultFieldResolver(source, args, context, info));
                    }
                },
                id: {
                    name: "id",
                    type: new GraphQLNonNull(GraphQLID)
                },
                page: {
                    description: "The page it is on.",
                    name: "page",
                    type: PageType,
                    extensions: {
                        gratos: {
                            semanticNonNull: true
                        }
                    },
                    resolve(source) {
                        return source.page();
                    }
                },
                text: {
                    description: "Its text.",
                    name: "text",
                    type: GraphQLString,
                    resolve(source, args, context, info) {
                        return assertNonNull(defaultFieldResolver(source, args, context, info));
                    }
                }
            };
        },
        interfaces() {
            return [NodeType];
        }
    });
    const CodeSampleType: GraphQLObjectType = new GraphQLObjectType({
        name: "CodeSample",
        description: "TypeScript, and the GraphQL schema Gratos generates from it.",
        fields() {
            return {
                file: {
                    description: "The TypeScript file, from the repository's root.",
                    name: "file",
                    type: GraphQLString,
                    resolve(source, args, context, info) {
                        return assertNonNull(defaultFieldResolver(source, args, context, info));
                    }
                },
                id: {
                    name: "id",
                    type: new GraphQLNonNull(GraphQLID)
                },
                sdl: {
                    description: "The GraphQL schema the gratos CLI generates.",
                    name: "sdl",
                    type: GraphQLString,
                    resolve(source, args, context, info) {
                        return assertNonNull(defaultFieldResolver(source, args, context, info));
                    }
                },
                sdlFile: {
                    description: "The generated schema's file, from the repository's root.",
                    name: "sdlFile",
                    type: GraphQLString,
                    resolve(source, args, context, info) {
                        return assertNonNull(defaultFieldResolver(source, args, context, info));
                    }
                },
                sdlHtml: {
                    description: "The GraphQL schema, highlighted.",
                    name: "sdlHtml",
                    type: GraphQLString,
                    resolve(source, args, context, info) {
                        return assertNonNull(defaultFieldResolver(source, args, context, info));
                    }
                },
                typescript: {
                    description: "The TypeScript source.",
                    name: "typescript",
                    type: GraphQLString,
                    resolve(source, args, context, info) {
                        return assertNonNull(defaultFieldResolver(source, args, context, info));
                    }
                },
                typescriptHtml: {
                    description: "The TypeScript source, highlighted.",
                    name: "typescriptHtml",
                    type: GraphQLString,
                    resolve(source, args, context, info) {
                        return assertNonNull(defaultFieldResolver(source, args, context, info));
                    }
                }
            };
        },
        interfaces() {
            return [NodeType];
        }
    });
    const PageType: GraphQLObjectType = new GraphQLObjectType({
        name: "Page",
        description: "A page of the documentation.",
        fields() {
            return {
                description: {
                    description: "Its first paragraph, as text.",
                    name: "description",
                    type: GraphQLString,
                    resolve(source, args, context, info) {
                        return assertNonNull(defaultFieldResolver(source, args, context, info));
                    }
                },
                headings: {
                    description: "Its h2 and h3 headings, in order: the page's \"On this page\".",
                    name: "headings",
                    type: new GraphQLList(new GraphQLNonNull(HeadingType)),
                    resolve(source) {
                        return assertNonNull(source.headings());
                    }
                },
                html: {
                    description: "Its body as HTML, every code block highlighted (its h1 is the title).",
                    name: "html",
                    type: GraphQLString,
                    resolve(source, args, context, info) {
                        return assertNonNull(defaultFieldResolver(source, args, context, info));
                    }
                },
                id: {
                    name: "id",
                    type: new GraphQLNonNull(GraphQLID)
                },
                next: {
                    description: "The page after it in the sidebar; null for the last.",
                    name: "next",
                    type: PageType,
                    resolve(source) {
                        return source.next();
                    }
                },
                previous: {
                    description: "The page before it in the sidebar; null for the first.",
                    name: "previous",
                    type: PageType,
                    resolve(source) {
                        return source.previous();
                    }
                },
                related: {
                    description: "The other pages, most related first.",
                    name: "related",
                    type: PageConnectionType,
                    args: {
                        after: {
                            type: GraphQLString
                        },
                        first: {
                            type: GraphQLInt
                        }
                    },
                    extensions: {
                        gratos: {
                            semanticNonNull: true
                        }
                    },
                    resolve(source, args) {
                        return source.related(args.first, args.after);
                    }
                },
                samples: {
                    description: "The code samples it shows, in order.",
                    name: "samples",
                    type: new GraphQLList(new GraphQLNonNull(CodeSampleType)),
                    extensions: {
                        gratos: {
                            semanticNonNull: true
                        }
                    },
                    resolve(source) {
                        return source.samples();
                    }
                },
                section: {
                    description: "The sidebar section it belongs to.",
                    name: "section",
                    type: NavSectionType,
                    extensions: {
                        gratos: {
                            semanticNonNull: true
                        }
                    },
                    resolve(source) {
                        return source.section();
                    }
                },
                slug: {
                    description: "Its URL segment, under /docs/.",
                    name: "slug",
                    type: GraphQLString,
                    resolve(source, args, context, info) {
                        return assertNonNull(defaultFieldResolver(source, args, context, info));
                    }
                },
                title: {
                    name: "title",
                    type: GraphQLString,
                    resolve(source, args, context, info) {
                        return assertNonNull(defaultFieldResolver(source, args, context, info));
                    }
                }
            };
        },
        interfaces() {
            return [NodeType];
        }
    });
    const PageEdgeType: GraphQLObjectType = new GraphQLObjectType({
        name: "PageEdge",
        description: "One item of a connection, and where it is.",
        fields() {
            return {
                cursor: {
                    description: "Pass it as `after` to get the items after this one.",
                    name: "cursor",
                    type: GraphQLString,
                    resolve(source, args, context, info) {
                        return assertNonNull(defaultFieldResolver(source, args, context, info));
                    }
                },
                node: {
                    name: "node",
                    type: PageType,
                    resolve(source, args, context, info) {
                        return assertNonNull(defaultFieldResolver(source, args, context, info));
                    }
                }
            };
        }
    });
    const PageConnectionType: GraphQLObjectType = new GraphQLObjectType({
        name: "PageConnection",
        description: "A page of a list, in the shape of Relay's connection spec.",
        fields() {
            return {
                edges: {
                    name: "edges",
                    type: new GraphQLList(new GraphQLNonNull(PageEdgeType)),
                    resolve(source, args, context, info) {
                        return assertNonNull(defaultFieldResolver(source, args, context, info));
                    }
                },
                pageInfo: {
                    name: "pageInfo",
                    type: new GraphQLNonNull(PageInfoType)
                }
            };
        }
    });
    const NavSectionType: GraphQLObjectType = new GraphQLObjectType({
        name: "NavSection",
        description: "A group of pages in the sidebar.",
        fields() {
            return {
                id: {
                    name: "id",
                    type: new GraphQLNonNull(GraphQLID)
                },
                pages: {
                    description: "Its pages, in order.",
                    name: "pages",
                    type: PageConnectionType,
                    args: {
                        after: {
                            type: GraphQLString
                        },
                        first: {
                            type: GraphQLInt
                        }
                    },
                    extensions: {
                        gratos: {
                            semanticNonNull: true
                        }
                    },
                    resolve(source, args) {
                        return source.pages(args.first, args.after);
                    }
                },
                slug: {
                    name: "slug",
                    type: GraphQLString,
                    resolve(source, args, context, info) {
                        return assertNonNull(defaultFieldResolver(source, args, context, info));
                    }
                },
                title: {
                    name: "title",
                    type: GraphQLString,
                    resolve(source, args, context, info) {
                        return assertNonNull(defaultFieldResolver(source, args, context, info));
                    }
                }
            };
        },
        interfaces() {
            return [NodeType];
        }
    });
    const SearchHitType: GraphQLObjectType = new GraphQLObjectType({
        name: "SearchHit",
        description: "A page, or a section of a page under its heading, that matches a search.",
        fields() {
            return {
                pageTitle: {
                    description: "The title of the page it is on.",
                    name: "pageTitle",
                    type: GraphQLString,
                    resolve(source, args, context, info) {
                        return assertNonNull(defaultFieldResolver(source, args, context, info));
                    }
                },
                section: {
                    description: "The title of the page's sidebar section.",
                    name: "section",
                    type: GraphQLString,
                    resolve(source, args, context, info) {
                        return assertNonNull(defaultFieldResolver(source, args, context, info));
                    }
                },
                snippet: {
                    description: "The text around the match, as HTML: escaped, with each term in <mark> and no other markup.\nNull before the ranked stage.",
                    name: "snippet",
                    type: GraphQLString
                },
                title: {
                    description: "The heading's text, or the page's title.",
                    name: "title",
                    type: GraphQLString,
                    resolve(source, args, context, info) {
                        return assertNonNull(defaultFieldResolver(source, args, context, info));
                    }
                },
                url: {
                    description: "Its URL: the page's, with the heading's anchor.",
                    name: "url",
                    type: GraphQLString,
                    resolve(source, args, context, info) {
                        return assertNonNull(defaultFieldResolver(source, args, context, info));
                    }
                }
            };
        }
    });
    const SearchStageType: GraphQLEnumType = new GraphQLEnumType({
        description: "The stages of a search, in the order Subscription.search sends them.",
        name: "SearchStage",
        values: {
            FULL_TEXT: {
                value: "FULL_TEXT"
            },
            RANKED: {
                value: "RANKED"
            },
            TITLES: {
                value: "TITLES"
            }
        }
    });
    const SearchResultsType: GraphQLObjectType = new GraphQLObjectType({
        name: "SearchResults",
        description: "One stage of a search.",
        fields() {
            return {
                hits: {
                    description: "Its hits, at most 50, best first.",
                    name: "hits",
                    type: new GraphQLList(new GraphQLNonNull(SearchHitType)),
                    resolve(source, args, context, info) {
                        return assertNonNull(defaultFieldResolver(source, args, context, info));
                    }
                },
                query: {
                    description: "The query, as it was sent, cut to its first 200 characters (the rest is never read).",
                    name: "query",
                    type: GraphQLString,
                    resolve(source, args, context, info) {
                        return assertNonNull(defaultFieldResolver(source, args, context, info));
                    }
                },
                stage: {
                    name: "stage",
                    type: SearchStageType,
                    resolve(source, args, context, info) {
                        return assertNonNull(defaultFieldResolver(source, args, context, info));
                    }
                }
            };
        }
    });
    const QueryType: GraphQLObjectType = new GraphQLObjectType({
        name: "Query",
        fields() {
            return {
                changelog: {
                    description: "Every release of both packages, newest first.",
                    name: "changelog",
                    type: ChangelogEntryConnectionType,
                    args: {
                        after: {
                            type: GraphQLString
                        },
                        first: {
                            type: GraphQLInt
                        }
                    },
                    extensions: {
                        gratos: {
                            semanticNonNull: true
                        }
                    },
                    resolve(_source, args) {
                        return queryChangelogResolver(args.first, args.after);
                    }
                },
                demoPage: {
                    description: "One demo page, by its slug; null when there is none.",
                    name: "demoPage",
                    type: DemoPageType,
                    args: {
                        slug: {
                            type: new GraphQLNonNull(GraphQLString)
                        }
                    },
                    resolve(_source, args) {
                        return queryDemoPageResolver(args.slug);
                    }
                },
                navigation: {
                    description: "The sidebar's sections, in order.",
                    name: "navigation",
                    type: new GraphQLList(new GraphQLNonNull(NavSectionType)),
                    extensions: {
                        gratos: {
                            semanticNonNull: true
                        }
                    },
                    resolve() {
                        return queryNavigationResolver();
                    }
                },
                node: {
                    description: "Any record, by its global id.",
                    name: "node",
                    type: NodeType,
                    args: {
                        id: {
                            type: new GraphQLNonNull(GraphQLID)
                        }
                    },
                    extensions: {
                        gratos: {
                            semanticNonNull: true
                        }
                    },
                    resolve(_source, args) {
                        return queryNodeResolver(args.id);
                    }
                },
                page: {
                    description: "One page, by its slug; null when there is none.",
                    name: "page",
                    type: PageType,
                    args: {
                        slug: {
                            type: new GraphQLNonNull(GraphQLString)
                        }
                    },
                    resolve(_source, args) {
                        return queryPageResolver(args.slug);
                    }
                },
                pages: {
                    description: "Every page, in sidebar order.",
                    name: "pages",
                    type: PageConnectionType,
                    args: {
                        after: {
                            type: GraphQLString
                        },
                        first: {
                            type: GraphQLInt
                        }
                    },
                    extensions: {
                        gratos: {
                            semanticNonNull: true
                        }
                    },
                    resolve(_source, args) {
                        return queryPagesResolver(args.first, args.after);
                    }
                },
                search: {
                    description: "Searches the documentation: the ranked matches, with snippets (Subscription.search's last\nstage).",
                    name: "search",
                    type: SearchResultsType,
                    args: {
                        query: {
                            type: new GraphQLNonNull(GraphQLString)
                        }
                    },
                    extensions: {
                        gratos: {
                            semanticNonNull: true
                        }
                    },
                    resolve(_source, args) {
                        return querySearchResolver(args.query);
                    }
                }
            };
        }
    });
    const TickType: GraphQLObjectType = new GraphQLObjectType({
        name: "Tick",
        description: "One tick of the counter.",
        fields() {
            return {
                n: {
                    description: "Its number, from 1.",
                    name: "n",
                    type: GraphQLInt,
                    resolve(source, args, context, info) {
                        return assertNonNull(defaultFieldResolver(source, args, context, info));
                    }
                },
                of: {
                    description: "How many ticks there are in all.",
                    name: "of",
                    type: GraphQLInt,
                    resolve(source, args, context, info) {
                        return assertNonNull(defaultFieldResolver(source, args, context, info));
                    }
                }
            };
        }
    });
    const SubscriptionType: GraphQLObjectType = new GraphQLObjectType({
        name: "Subscription",
        fields() {
            return {
                search: {
                    description: "Searches the documentation in three stages, one event each: title matches at once, then\nfull-text matches, then the ranked matches with snippets; then completes. A client that types\nreplaces the subscription on each keystroke.",
                    name: "search",
                    type: SearchResultsType,
                    args: {
                        query: {
                            type: new GraphQLNonNull(GraphQLString)
                        }
                    },
                    subscribe(_source, args) {
                        return subscriptionSearchResolver(args.query);
                    },
                    resolve(payload) {
                        return assertNonNull(payload);
                    }
                },
                tick: {
                    description: "Ticks `count` times (at most 20), the first at once and then every `everyMs` (between 50 ms\nand 10 s), then completes.",
                    name: "tick",
                    type: TickType,
                    args: {
                        count: {
                            type: new GraphQLNonNull(GraphQLInt)
                        },
                        everyMs: {
                            type: new GraphQLNonNull(GraphQLInt)
                        }
                    },
                    subscribe(_source, args) {
                        return subscriptionTickResolver(args.count, args.everyMs);
                    },
                    resolve(payload) {
                        return assertNonNull(payload);
                    }
                }
            };
        }
    });
    return new GraphQLSchema({
        directives: [...specifiedDirectives, new GraphQLDirective({
                name: "semanticNonNull",
                locations: [DirectiveLocation.FIELD_DEFINITION],
                description: "Indicates that a position is semantically non null: it is only null if there is a matching error in the `errors` array.\nIn all other cases, the position is non-null.\n\nTools doing code generation may use this information to generate the position as non-null if field errors are handled out of band:\n\n```graphql\ntype User {\n    # email is semantically non-null and can be generated as non-null by error-handling clients.\n    email: String @semanticNonNull\n}\n```\n\nThe `levels` argument indicates what levels are semantically non null in case of lists:\n\n```graphql\ntype User {\n    # friends is semantically non null\n    friends: [User] @semanticNonNull # same as @semanticNonNull(levels: [0])\n\n    # every friends[k] is semantically non null\n    friends: [User] @semanticNonNull(levels: [1])\n\n    # friends as well as every friends[k] is semantically non null\n    friends: [User] @semanticNonNull(levels: [0, 1])\n}\n```\n\n`levels` are zero indexed.\nPassing a negative level or a level greater than the list dimension is an error.",
                args: {
                    levels: {
                        type: new GraphQLList(GraphQLInt),
                        defaultValue: [0]
                    }
                }
            })],
        query: QueryType,
        subscription: SubscriptionType,
        types: [SearchStageType, NodeType, ChangelogEntryType, ChangelogEntryConnectionType, ChangelogEntryEdgeType, CodeSampleType, DemoPageType, DemoSectionType, HeadingType, NavSectionType, PageType, PageConnectionType, PageEdgeType, PageInfoType, QueryType, SearchHitType, SearchResultsType, SubscriptionType, TickType]
    });
}
