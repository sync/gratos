import changelogEntries_query from "../../../docs/src/generated/relay/changelogEntries_query.graphql.ts";
import changelogQuery from "../../../docs/src/generated/relay/changelogQuery.graphql.ts";
import sidebar_navigation from "../../../docs/src/generated/relay/sidebar_navigation.graphql.ts";
import { register } from "../relay.ts";

register({ changelogEntries_query, changelogQuery, sidebar_navigation });
