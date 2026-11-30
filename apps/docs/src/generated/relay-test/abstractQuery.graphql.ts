/**
 * @generated SignedSource<<69203b655cc4f7e2e5e7a1d1022be489>>
 * @lightSyntaxTransform
 */

/* tslint:disable */
/* eslint-disable */
// @ts-nocheck

import type { ConcreteRequest } from 'relay-runtime';
import type { FragmentRefs } from "relay-runtime";
export type abstractQuery$variables = Record<PropertyKey, never>;
export type abstractQuery$data = {
  readonly " $fragmentSpreads": FragmentRefs<"abstract_body" | "abstract_readingTime">;
};
export type abstractQuery = {
  response: abstractQuery$data;
  variables: abstractQuery$variables;
};

const node: ConcreteRequest = (function(){
var v0 = {
  "alias": null,
  "args": null,
  "kind": "ScalarField",
  "name": "id",
  "storageKey": null
};
return {
  "fragment": {
    "argumentDefinitions": [],
    "kind": "Fragment",
    "metadata": null,
    "name": "abstractQuery",
    "selections": [
      {
        "kind": "Defer",
        "selections": [
          {
            "args": null,
            "kind": "FragmentSpread",
            "name": "abstract_readingTime"
          }
        ]
      },
      {
        "kind": "Defer",
        "selections": [
          {
            "args": null,
            "kind": "FragmentSpread",
            "name": "abstract_body"
          }
        ]
      }
    ],
    "type": "Query",
    "abstractKey": null
  },
  "kind": "Request",
  "operation": {
    "argumentDefinitions": [],
    "kind": "Operation",
    "name": "abstractQuery",
    "selections": [
      {
        "if": null,
        "kind": "Defer",
        "label": "abstractQuery$defer$abstract_readingTime",
        "selections": [
          {
            "alias": null,
            "args": [
              {
                "kind": "Literal",
                "name": "id",
                "value": "RGVtb1BhZ2U6cmVsYXk"
              }
            ],
            "concreteType": null,
            "kind": "LinkedField",
            "name": "node",
            "plural": false,
            "selections": [
              {
                "alias": null,
                "args": null,
                "kind": "ScalarField",
                "name": "__typename",
                "storageKey": null
              },
              {
                "kind": "InlineFragment",
                "selections": [
                  {
                    "alias": null,
                    "args": null,
                    "kind": "ScalarField",
                    "name": "readingTime",
                    "storageKey": null
                  }
                ],
                "type": "DemoPage",
                "abstractKey": null
              },
              (v0/*:: as any*/)
            ],
            "storageKey": "node(id:\"RGVtb1BhZ2U6cmVsYXk\")"
          }
        ]
      },
      {
        "if": null,
        "kind": "Defer",
        "label": "abstractQuery$defer$abstract_body",
        "selections": [
          {
            "alias": null,
            "args": [
              {
                "kind": "Literal",
                "name": "slug",
                "value": "relay"
              }
            ],
            "concreteType": "DemoPage",
            "kind": "LinkedField",
            "name": "demoPage",
            "plural": false,
            "selections": [
              {
                "alias": null,
                "args": null,
                "kind": "ScalarField",
                "name": "body",
                "storageKey": null
              },
              (v0/*:: as any*/)
            ],
            "storageKey": "demoPage(slug:\"relay\")"
          }
        ]
      }
    ]
  },
  "params": {
    "cacheID": "f8184c2c8176e4bdd7e47148b933169d",
    "id": null,
    "metadata": {},
    "name": "abstractQuery",
    "operationKind": "query",
    "text": "query abstractQuery {\n  ...abstract_readingTime @defer(label: \"abstractQuery$defer$abstract_readingTime\")\n  ...abstract_body @defer(label: \"abstractQuery$defer$abstract_body\")\n}\n\nfragment abstract_body on Query {\n  demoPage(slug: \"relay\") {\n    body\n    id\n  }\n}\n\nfragment abstract_readingTime on Query {\n  node(id: \"RGVtb1BhZ2U6cmVsYXk\") {\n    __typename\n    ... on DemoPage {\n      readingTime\n    }\n    id\n  }\n}\n"
  }
};
})();

(node as any).hash = "45f745ef34df07b80d0364c3466bb879";

export default node;
