import { GraphQLSchema, GraphQLDirective, DirectiveLocation, GraphQLList, GraphQLInt, specifiedDirectives, GraphQLObjectType, GraphQLInterfaceType, GraphQLID, GraphQLNonNull, GraphQLString, defaultFieldResolver } from "graphql";
import { node as queryNodeResolver } from "./../schema/Node.ts";
import { page as queryPageResolver, pages as queryPagesResolver } from "./../schema/Page.ts";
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
                    description: "The record's global id, the same for every query that reaches it.",
                    name: "id",
                    type: GraphQLID
                }
            };
        }
    });
    const SectionType: GraphQLObjectType = new GraphQLObjectType({
        name: "Section",
        description: "One section of a page.",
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
    const PageType: GraphQLObjectType = new GraphQLObjectType({
        name: "Page",
        description: "A documentation page.",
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
                    type: GraphQLID,
                    resolve(source, args, context, info) {
                        return assertNonNull(defaultFieldResolver(source, args, context, info));
                    }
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
                    type: new GraphQLList(new GraphQLNonNull(SectionType)),
                    resolve(source) {
                        return assertNonNull(source.sections());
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
    const QueryType: GraphQLObjectType = new GraphQLObjectType({
        name: "Query",
        fields() {
            return {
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
                    type: new GraphQLList(new GraphQLNonNull(PageType)),
                    extensions: {
                        gratos: {
                            semanticNonNull: true
                        }
                    },
                    resolve() {
                        return queryPagesResolver();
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
        types: [NodeType, PageType, QueryType, SectionType, SubscriptionType, TickType]
    });
}
