/**
 * @generated SignedSource<<b9d5e6f1b5c622b9620619d95fa4d8f9>>
 * @lightSyntaxTransform
 */

/* tslint:disable */
/* eslint-disable */
// @ts-nocheck

import type { ConcreteRequest } from 'relay-runtime';
export type nullItemQuery$variables = Record<PropertyKey, never>;
export type nullItemQuery$data = {
  readonly fixturePage: {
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
    "concreteType": "FixtureSection",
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
        "concreteType": "FixturePage",
        "kind": "LinkedField",
        "name": "fixturePage",
        "plural": false,
        "selections": [
          {
            "kind": "Stream",
            "selections": (v1/*:: as any*/)
          }
        ],
        "storageKey": "fixturePage(slug:\"getting-started\")"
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
        "concreteType": "FixturePage",
        "kind": "LinkedField",
        "name": "fixturePage",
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
        "storageKey": "fixturePage(slug:\"getting-started\")"
      }
    ]
  },
  "params": {
    "cacheID": "b83968f2f12b26cb3371822f5daacfe5",
    "id": null,
    "metadata": {},
    "name": "nullItemQuery",
    "operationKind": "query",
    "text": "query nullItemQuery {\n  fixturePage(slug: \"getting-started\") {\n    sections @stream(label: \"nullItemQuery$stream$sections\", initialCount: 0) {\n      heading\n      text\n    }\n    id\n  }\n}\n"
  }
};
})();

(node as any).hash = "8ca47bf4afb6a98bf613effdc9761463";

export default node;
