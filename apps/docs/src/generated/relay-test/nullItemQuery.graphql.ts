/**
 * @generated SignedSource<<956101784c58de0b78df0f66343ced86>>
 * @lightSyntaxTransform
 */

/* tslint:disable */
/* eslint-disable */
// @ts-nocheck

import type { ConcreteRequest } from 'relay-runtime';
export type nullItemQuery$variables = Record<PropertyKey, never>;
export type nullItemQuery$data = {
  readonly page: {
    readonly sections: ReadonlyArray<{
      readonly heading: string | null | undefined;
      readonly text: string | null | undefined;
    }> | null | undefined;
  } | null | undefined;
};
export type nullItemQuery = {
  response: nullItemQuery$data;
  variables: nullItemQuery$variables;
};

const node: ConcreteRequest = (function(){
var v0 = [
  {
    "kind": "Literal",
    "name": "slug",
    "value": "getting-started"
  }
],
v1 = [
  {
    "alias": null,
    "args": null,
    "concreteType": "Section",
    "kind": "LinkedField",
    "name": "sections",
    "plural": true,
    "selections": [
      {
        "alias": null,
        "args": null,
        "kind": "ScalarField",
        "name": "heading",
        "storageKey": null
      },
      {
        "alias": null,
        "args": null,
        "kind": "ScalarField",
        "name": "text",
        "storageKey": null
      }
    ],
    "storageKey": null
  }
];
return {
  "fragment": {
    "argumentDefinitions": [],
    "kind": "Fragment",
    "metadata": null,
    "name": "nullItemQuery",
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
            "kind": "Stream",
            "selections": (v1/*:: as any*/)
          }
        ],
        "storageKey": "page(slug:\"getting-started\")"
      }
    ],
    "type": "Query",
    "abstractKey": null
  },
  "kind": "Request",
  "operation": {
    "argumentDefinitions": [],
    "kind": "Operation",
    "name": "nullItemQuery",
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
            "if": null,
            "kind": "Stream",
            "label": "nullItemQuery$stream$sections",
            "selections": (v1/*:: as any*/)
          },
          {
            "alias": null,
            "args": null,
            "kind": "ScalarField",
            "name": "id",
            "storageKey": null
          }
        ],
        "storageKey": "page(slug:\"getting-started\")"
      }
    ]
  },
  "params": {
    "cacheID": "8d01537002b48c0c7d0145d3b17228a7",
    "id": null,
    "metadata": {},
    "name": "nullItemQuery",
    "operationKind": "query",
    "text": "query nullItemQuery {\n  page(slug: \"getting-started\") {\n    sections @stream(label: \"nullItemQuery$stream$sections\", initialCount: 0) {\n      heading\n      text\n    }\n    id\n  }\n}\n"
  }
};
})();

(node as any).hash = "4c5535e67fbb3cfe54cf1a9e785d6237";

export default node;
