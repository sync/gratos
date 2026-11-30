/**
 * @generated SignedSource<<7eb4b4b114467f334b0c52ff56441c3c>>
 * @lightSyntaxTransform
 */

/* tslint:disable */
/* eslint-disable */
// @ts-nocheck

import type { ConcreteRequest } from 'relay-runtime';
import type { FragmentRefs } from "relay-runtime";
export type fixtureQuery$variables = {
  slug: string;
};
export type fixtureQuery$data = {
  readonly fixturePage: {
    readonly body: string | null | undefined;
    readonly id: string;
    readonly sections: ReadonlyArray<{
      readonly heading: string | null | undefined;
      readonly text: string | null | undefined;
      readonly " $fragmentSpreads": FragmentRefs<"fixture_sectionDetail">;
    }> | null | undefined;
    readonly title: string | null | undefined;
    readonly " $fragmentSpreads": FragmentRefs<"fixture_readingTime">;
  } | null | undefined;
};
export type fixtureQuery = {
  response: fixtureQuery$data;
  variables: fixtureQuery$variables;
};

const node: ConcreteRequest = (function(){
var v0 = [
  {
    "defaultValue": null,
    "kind": "LocalArgument",
    "name": "slug"
  }
],
v1 = [
  {
    "kind": "Variable",
    "name": "slug",
    "variableName": "slug"
  }
],
v2 = {
  "alias": null,
  "args": null,
  "kind": "ScalarField",
  "name": "id",
  "storageKey": null
},
v3 = {
  "alias": null,
  "args": null,
  "kind": "ScalarField",
  "name": "title",
  "storageKey": null
},
v4 = {
  "alias": null,
  "args": null,
  "kind": "ScalarField",
  "name": "body",
  "storageKey": null
},
v5 = {
  "alias": null,
  "args": null,
  "kind": "ScalarField",
  "name": "heading",
  "storageKey": null
},
v6 = {
  "alias": null,
  "args": null,
  "kind": "ScalarField",
  "name": "text",
  "storageKey": null
};
return {
  "fragment": {
    "argumentDefinitions": (v0/*:: as any*/),
    "kind": "Fragment",
    "metadata": null,
    "name": "fixtureQuery",
    "selections": [
      {
        "alias": null,
        "args": (v1/*:: as any*/),
        "concreteType": "FixturePage",
        "kind": "LinkedField",
        "name": "fixturePage",
        "plural": false,
        "selections": [
          (v2/*:: as any*/),
          (v3/*:: as any*/),
          (v4/*:: as any*/),
          {
            "kind": "Defer",
            "selections": [
              {
                "args": null,
                "kind": "FragmentSpread",
                "name": "fixture_readingTime"
              }
            ]
          },
          {
            "kind": "Stream",
            "selections": [
              {
                "alias": null,
                "args": null,
                "concreteType": "FixtureSection",
                "kind": "LinkedField",
                "name": "sections",
                "plural": true,
                "selections": [
                  (v5/*:: as any*/),
                  (v6/*:: as any*/),
                  {
                    "kind": "Defer",
                    "selections": [
                      {
                        "args": null,
                        "kind": "FragmentSpread",
                        "name": "fixture_sectionDetail"
                      }
                    ]
                  }
                ],
                "storageKey": null
              }
            ]
          }
        ],
        "storageKey": null
      }
    ],
    "type": "Query",
    "abstractKey": null
  },
  "kind": "Request",
  "operation": {
    "argumentDefinitions": (v0/*:: as any*/),
    "kind": "Operation",
    "name": "fixtureQuery",
    "selections": [
      {
        "alias": null,
        "args": (v1/*:: as any*/),
        "concreteType": "FixturePage",
        "kind": "LinkedField",
        "name": "fixturePage",
        "plural": false,
        "selections": [
          (v2/*:: as any*/),
          (v3/*:: as any*/),
          (v4/*:: as any*/),
          {
            "if": null,
            "kind": "Defer",
            "label": "fixtureQuery$defer$fixture_readingTime",
            "selections": [
              {
                "alias": null,
                "args": null,
                "kind": "ScalarField",
                "name": "readingTime",
                "storageKey": null
              }
            ]
          },
          {
            "if": null,
            "kind": "Stream",
            "label": "fixtureQuery$stream$sections",
            "selections": [
              {
                "alias": null,
                "args": null,
                "concreteType": "FixtureSection",
                "kind": "LinkedField",
                "name": "sections",
                "plural": true,
                "selections": [
                  (v5/*:: as any*/),
                  (v6/*:: as any*/),
                  {
                    "if": null,
                    "kind": "Defer",
                    "label": "fixtureQuery$defer$fixture_sectionDetail",
                    "selections": [
                      {
                        "alias": null,
                        "args": null,
                        "kind": "ScalarField",
                        "name": "detail",
                        "storageKey": null
                      }
                    ]
                  }
                ],
                "storageKey": null
              }
            ]
          }
        ],
        "storageKey": null
      }
    ]
  },
  "params": {
    "cacheID": "5c225e9efe164e42820149dae4aaf8d7",
    "id": null,
    "metadata": {},
    "name": "fixtureQuery",
    "operationKind": "query",
    "text": "query fixtureQuery(\n  $slug: String!\n) {\n  fixturePage(slug: $slug) {\n    id\n    title\n    body\n    ...fixture_readingTime @defer(label: \"fixtureQuery$defer$fixture_readingTime\")\n    sections @stream(label: \"fixtureQuery$stream$sections\", initialCount: 0) {\n      heading\n      text\n      ...fixture_sectionDetail @defer(label: \"fixtureQuery$defer$fixture_sectionDetail\")\n    }\n  }\n}\n\nfragment fixture_readingTime on FixturePage {\n  readingTime\n}\n\nfragment fixture_sectionDetail on FixtureSection {\n  detail\n}\n"
  }
};
})();

(node as any).hash = "ac1ba4ca691baebc0783c2b2500e6aa1";

export default node;
