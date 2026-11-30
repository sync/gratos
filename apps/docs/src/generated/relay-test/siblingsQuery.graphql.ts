/**
 * @generated SignedSource<<0e68d94415b5d4fc21ec6d2984fb2ebe>>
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
            "concreteType": "Page",
            "kind": "LinkedField",
            "name": "page",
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
            "storageKey": "page(slug:\"relay\")"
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
              (v1/*:: as any*/)
            ],
            "storageKey": "page(slug:\"relay\")"
          }
        ]
      }
    ]
  },
  "params": {
    "cacheID": "597f01e84312497485353f7aa0fde16e",
    "id": null,
    "metadata": {},
    "name": "siblingsQuery",
    "operationKind": "query",
    "text": "query siblingsQuery {\n  ...siblings_readingTime @defer(label: \"siblingsQuery$defer$siblings_readingTime\")\n  ...siblings_body @defer(label: \"siblingsQuery$defer$siblings_body\")\n}\n\nfragment siblings_body on Query {\n  page(slug: \"relay\") {\n    body\n    id\n  }\n}\n\nfragment siblings_readingTime on Query {\n  page(slug: \"relay\") {\n    readingTime\n    id\n  }\n}\n"
  }
};
})();

(node as any).hash = "245050113a40b75327371cc08e2044fe";

export default node;
