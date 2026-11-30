/**
 * @generated SignedSource<<5829c18be1f8d9e91c3524ef14d4b40f>>
 * @lightSyntaxTransform
 */

/* tslint:disable */
/* eslint-disable */
// @ts-nocheck

import type { ConcreteRequest } from 'relay-runtime';
export type nullItemQuery$variables = Record<PropertyKey, never>;
export type nullItemQuery$data = {
  readonly demoPage: {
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
    "concreteType": "DemoSection",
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
        "concreteType": "DemoPage",
        "kind": "LinkedField",
        "name": "demoPage",
        "plural": false,
        "selections": [
          {
            "kind": "Stream",
            "selections": (v1/*:: as any*/)
          }
        ],
        "storageKey": "demoPage(slug:\"getting-started\")"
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
        "concreteType": "DemoPage",
        "kind": "LinkedField",
        "name": "demoPage",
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
        "storageKey": "demoPage(slug:\"getting-started\")"
      }
    ]
  },
  "params": {
    "cacheID": "30fbc959f20c5e9a66dce53de861ba9f",
    "id": null,
    "metadata": {},
    "name": "nullItemQuery",
    "operationKind": "query",
    "text": "query nullItemQuery {\n  demoPage(slug: \"getting-started\") {\n    sections @stream(label: \"nullItemQuery$stream$sections\", initialCount: 0) {\n      heading\n      text\n    }\n    id\n  }\n}\n"
  }
};
})();

(node as any).hash = "18060e08be8fe04879df22cc2b5de9ab";

export default node;
