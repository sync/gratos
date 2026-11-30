/**
 * @generated SignedSource<<d580a03225b73b922680fc5c104eff76>>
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
                "value": "UGFnZTpyZWxheQ"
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
                "type": "Page",
                "abstractKey": null
              },
              (v0/*:: as any*/)
            ],
            "storageKey": "node(id:\"UGFnZTpyZWxheQ\")"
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
            "concreteType": "Page",
            "kind": "LinkedField",
            "name": "page",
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
            "storageKey": "page(slug:\"relay\")"
          }
        ]
      }
    ]
  },
  "params": {
    "cacheID": "036bde25f64327e5387a62d8d84daa19",
    "id": null,
    "metadata": {},
    "name": "abstractQuery",
    "operationKind": "query",
    "text": "query abstractQuery {\n  ...abstract_readingTime @defer(label: \"abstractQuery$defer$abstract_readingTime\")\n  ...abstract_body @defer(label: \"abstractQuery$defer$abstract_body\")\n}\n\nfragment abstract_body on Query {\n  page(slug: \"relay\") {\n    body\n    id\n  }\n}\n\nfragment abstract_readingTime on Query {\n  node(id: \"UGFnZTpyZWxheQ\") {\n    __typename\n    ... on Page {\n      readingTime\n    }\n    id\n  }\n}\n"
  }
};
})();

(node as any).hash = "45f745ef34df07b80d0364c3466bb879";

export default node;
