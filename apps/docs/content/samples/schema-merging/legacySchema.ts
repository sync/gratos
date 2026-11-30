import { GraphQLObjectType, GraphQLSchema, GraphQLString } from "graphql";

// The schema your app serves today, built by another library (here graphql-js itself).
export const legacySchema = new GraphQLSchema({
  query: new GraphQLObjectType({
    name: "Query",
    fields: {
      farewell: { type: GraphQLString, resolve: () => "Goodbye from the legacy schema" },
    },
  }),
});
