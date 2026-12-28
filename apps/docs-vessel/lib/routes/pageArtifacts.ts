import page_related from "../../../docs/src/generated/relay/page_related.graphql.ts";
import pageQuery from "../../../docs/src/generated/relay/pageQuery.graphql.ts";
import sidebar_navigation from "../../../docs/src/generated/relay/sidebar_navigation.graphql.ts";
import { register } from "../relay.ts";

register({ page_related, pageQuery, sidebar_navigation });
