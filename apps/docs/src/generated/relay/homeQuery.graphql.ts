/**
 * @generated SignedSource<<e116398327dacaca5df8497477be98fe>>
 * @relayHash 3c4b482fd46aeac8180971cc14d8b9ed
 * @lightSyntaxTransform
 */

/* tslint:disable */
/* eslint-disable */
// @ts-nocheck

// @relayRequestID bba6f15e90dbb7112836b89bf9c3c2f83f6ba9b140c55d164b2163c225daed00

import type { ConcreteRequest } from 'relay-runtime';
export type homeQuery$variables = Record<PropertyKey, never>;
export type homeQuery$data = {
  readonly navigation: ReadonlyArray<{
    readonly id: string;
    readonly pages: {
      readonly edges: ReadonlyArray<{
        readonly node: {
          readonly id: string;
          readonly slug: string | null | undefined;
          readonly title: string | null | undefined;
        } | null | undefined;
      }> | null | undefined;
    } | null | undefined;
    readonly title: string | null | undefined;
  }> | null | undefined;
  readonly page: {
    readonly samples: ReadonlyArray<{
      readonly file: string | null | undefined;
      readonly id: string;
      readonly sdlFile: string | null | undefined;
      readonly sdlHtml: string | null | undefined;
      readonly typescriptHtml: string | null | undefined;
    }> | null | undefined;
  } | null | undefined;
};
export type homeQuery = {
  response: homeQuery$data;
  variables: homeQuery$variables;
};

const node: ConcreteRequest = (function(){
var v0 = {
  "alias": null,
  "args": null,
  "kind": "ScalarField",
  "name": "id",
  "storageKey": null
},
v1 = {
  "alias": null,
  "args": null,
  "kind": "ScalarField",
  "name": "title",
  "storageKey": null
},
v2 = {
  "alias": null,
  "args": null,
  "concreteType": "NavSection",
  "kind": "LinkedField",
  "name": "navigation",
  "plural": true,
  "selections": [
    (v0/*:: as any*/),
    (v1/*:: as any*/),
    {
      "alias": null,
      "args": [
        {
          "kind": "Literal",
          "name": "first",
          "value": 50
        }
      ],
      "concreteType": "PageConnection",
      "kind": "LinkedField",
      "name": "pages",
      "plural": false,
      "selections": [
        {
          "alias": null,
          "args": null,
          "concreteType": "PageEdge",
          "kind": "LinkedField",
          "name": "edges",
          "plural": true,
          "selections": [
            {
              "alias": null,
              "args": null,
              "concreteType": "Page",
              "kind": "LinkedField",
              "name": "node",
              "plural": false,
              "selections": [
                (v0/*:: as any*/),
                {
                  "alias": null,
                  "args": null,
                  "kind": "ScalarField",
                  "name": "slug",
                  "storageKey": null
                },
                (v1/*:: as any*/)
              ],
              "storageKey": null
            }
          ],
          "storageKey": null
        }
      ],
      "storageKey": "pages(first:50)"
    }
  ],
  "storageKey": null
},
v3 = [
  {
    "kind": "Literal",
    "name": "slug",
    "value": "getting-started"
  }
],
v4 = {
  "alias": null,
  "args": null,
  "concreteType": "CodeSample",
  "kind": "LinkedField",
  "name": "samples",
  "plural": true,
  "selections": [
    (v0/*:: as any*/),
    {
      "alias": null,
      "args": null,
      "kind": "ScalarField",
      "name": "file",
      "storageKey": null
    },
    {
      "alias": null,
      "args": null,
      "kind": "ScalarField",
      "name": "sdlFile",
      "storageKey": null
    },
    {
      "alias": null,
      "args": null,
      "kind": "ScalarField",
      "name": "typescriptHtml",
      "storageKey": null
    },
    {
      "alias": null,
      "args": null,
      "kind": "ScalarField",
      "name": "sdlHtml",
      "storageKey": null
    }
  ],
  "storageKey": null
};
return {
  "fragment": {
    "argumentDefinitions": [],
    "kind": "Fragment",
    "metadata": null,
    "name": "homeQuery",
    "selections": [
      (v2/*:: as any*/),
      {
        "alias": null,
        "args": (v3/*:: as any*/),
        "concreteType": "Page",
        "kind": "LinkedField",
        "name": "page",
        "plural": false,
        "selections": [
          (v4/*:: as any*/)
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
    "name": "homeQuery",
    "selections": [
      (v2/*:: as any*/),
      {
        "alias": null,
        "args": (v3/*:: as any*/),
        "concreteType": "Page",
        "kind": "LinkedField",
        "name": "page",
        "plural": false,
        "selections": [
          (v4/*:: as any*/),
          (v0/*:: as any*/)
        ],
        "storageKey": "page(slug:\"getting-started\")"
      }
    ]
  },
  "params": {
    "id": "bba6f15e90dbb7112836b89bf9c3c2f83f6ba9b140c55d164b2163c225daed00",
    "metadata": {},
    "name": "homeQuery",
    "operationKind": "query",
    "text": null
  }
};
})();

(node as any).hash = "598edfcc834f4670521813eb862331f0";

export default node;
