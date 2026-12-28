import searchQuery from "../../../docs/src/generated/relay/searchQuery.graphql.ts";
import sidebar_navigation from "../../../docs/src/generated/relay/sidebar_navigation.graphql.ts";
import { register } from "../relay.ts";

register({ searchQuery, sidebar_navigation });
