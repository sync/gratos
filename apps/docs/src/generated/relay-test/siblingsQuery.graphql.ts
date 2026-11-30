/**
 * @generated SignedSource<<809f0fa79426b96d19002fcdc8a85a9e>>
 * @lightSyntaxTransform
 */

/* tslint:disable */
/* eslint-disable */
// @ts-nocheck

import type { ConcreteRequest } from 'relay-runtime';
import type { FragmentRefs } from "relay-runtime";
export type siblingsQuery$variables = Record<PropertyKey, never>;
export type siblingsQuery$data = {
  readonly " $fragmentSpreads": FragmentRefs<"siblings_body" | "siblings_readingTime">;
};
export type siblingsQuery = {
  response: siblingsQuery$data;
  variables: siblingsQuery$variables;
};

const node: ConcreteRequest = (function(){
var v0 = [
  {
    "kind": "Literal",
    "name": "slug",
    "value": "relay"
  }
],
v1 = {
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
    "name": "siblingsQuery",
    "selections": [
      {
        "kind": "Defer",
        "selections": [
          {
            "args": null,
            "kind": "FragmentSpread",
            "name": "siblings_readingTime"
          }
        ]
      },
      {
        "kind": "Defer",
        "selections": [
          {
            "args": null,
            "kind": "FragmentSpread",
            "name": "siblings_body"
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
    "name": "siblingsQuery",
    "selections": [
      {
        "if": null,
        "kind": "Defer",
        "label": "siblingsQuery$defer$siblings_readingTime",
        "selections": [
          {
            "alias": null,
            "args": (v0/*:: as any*/),
            "concreteType": "FixturePage",
            "kind": "LinkedField",
            "name": "fixturePage",
            "plural": false,
            "selections": [
              {
                "alias": null,
                "args": null,
                "kind": "ScalarField",
                "name": "readingTime",
                "storageKey": null
              },
              (v1/*:: as any*/)
            ],
            "storageKey": "fixturePage(slug:\"relay\")"
          }
        ]
      },
      {
        "if": null,
        "kind": "Defer",
        "label": "siblingsQuery$defer$siblings_body",
        "selections": [
          {
            "alias": null,
            "args": (v0/*:: as any*/),
            "concreteType": "FixturePage",
            "kind": "LinkedField",
            "name": "fixturePage",
            "plural": false,
            "selections": [
              {
                "alias": null,
                "args": null,
                "kind": "ScalarField",
                "name": "body",
                "storageKey": null
              },
              (v1/*:: as any*/)
            ],
            "storageKey": "fixturePage(slug:\"relay\")"
          }
        ]
      }
    ]
  },
  "params": {
    "cacheID": "cf0c9f0fbebad5d3e86822414c7c2853",
    "id": null,
    "metadata": {},
    "name": "siblingsQuery",
    "operationKind": "query",
    "text": "query siblingsQuery {\n  ...siblings_readingTime @defer(label: \"siblingsQuery$defer$siblings_readingTime\")\n  ...siblings_body @defer(label: \"siblingsQuery$defer$siblings_body\")\n}\n\nfragment siblings_body on Query {\n  fixturePage(slug: \"relay\") {\n    body\n    id\n  }\n}\n\nfragment siblings_readingTime on Query {\n  fixturePage(slug: \"relay\") {\n    readingTime\n    id\n  }\n}\n"
  }
};
})();

(node as any).hash = "245050113a40b75327371cc08e2044fe";

export default node;
