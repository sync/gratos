/**
 * @generated SignedSource<<0bac53bf063126f70284335bc2ce9b45>>
 * @relayHash 65093d0c894399e7e44a7d835df5bb31
 * @lightSyntaxTransform
 */

/* tslint:disable */
/* eslint-disable */
// @ts-nocheck

// @relayRequestID 33f3d0c63df0b13dedf7d2af2dccd5454c8fdfa76e6475a0e78cfff9ba6df8da

import type { ConcreteRequest } from 'relay-runtime';
import type { FragmentRefs } from "relay-runtime";
export type demoQuery$variables = {
  slug: string;
};
export type demoQuery$data = {
  readonly demoPage: {
    readonly body: string | null | undefined;
    readonly id: string | null | undefined;
    readonly sections: ReadonlyArray<{
      readonly heading: string | null | undefined;
      readonly text: string | null | undefined;
      readonly " $fragmentSpreads": FragmentRefs<"demo_sectionDetail">;
    }> | null | undefined;
    readonly title: string | null | undefined;
    readonly " $fragmentSpreads": FragmentRefs<"demo_readingTime">;
  } | null | undefined;
};
export type demoQuery = {
  response: demoQuery$data;
  variables: demoQuery$variables;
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
    "name": "demoQuery",
    "selections": [
      {
        "alias": null,
        "args": (v1/*:: as any*/),
        "concreteType": "DemoPage",
        "kind": "LinkedField",
        "name": "demoPage",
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
                "name": "demo_readingTime"
              }
            ]
          },
          {
            "kind": "Stream",
            "selections": [
              {
                "alias": null,
                "args": null,
                "concreteType": "DemoSection",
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
                        "name": "demo_sectionDetail"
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
    "name": "demoQuery",
    "selections": [
      {
        "alias": null,
        "args": (v1/*:: as any*/),
        "concreteType": "DemoPage",
        "kind": "LinkedField",
        "name": "demoPage",
        "plural": false,
        "selections": [
          (v2/*:: as any*/),
          (v3/*:: as any*/),
          (v4/*:: as any*/),
          {
            "if": null,
            "kind": "Defer",
            "label": "demoQuery$defer$demo_readingTime",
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
            "label": "demoQuery$stream$sections",
            "selections": [
              {
                "alias": null,
                "args": null,
                "concreteType": "DemoSection",
                "kind": "LinkedField",
                "name": "sections",
                "plural": true,
                "selections": [
                  (v5/*:: as any*/),
                  (v6/*:: as any*/),
                  {
                    "if": null,
                    "kind": "Defer",
                    "label": "demoQuery$defer$demo_sectionDetail",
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
    "id": "33f3d0c63df0b13dedf7d2af2dccd5454c8fdfa76e6475a0e78cfff9ba6df8da",
    "metadata": {},
    "name": "demoQuery",
    "operationKind": "query",
    "text": null
  }
};
})();

(node as any).hash = "cfee80b1b4de5a88c945b8e4bb3a0395";

export default node;
