/**
 * @generated SignedSource<<0d2d875246c1b3a8dbc4dfe857063763>>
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
                "value": "Rml4dHVyZVBhZ2U6cmVsYXk"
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
                "type": "FixturePage",
                "abstractKey": null
              },
              (v0/*:: as any*/)
            ],
            "storageKey": "node(id:\"Rml4dHVyZVBhZ2U6cmVsYXk\")"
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
              (v0/*:: as any*/)
            ],
            "storageKey": "fixturePage(slug:\"relay\")"
          }
        ]
      }
    ]
  },
  "params": {
    "cacheID": "a018a673b2ccbf898e53af58cbc0cb06",
    "id": null,
    "metadata": {},
    "name": "abstractQuery",
    "operationKind": "query",
    "text": "query abstractQuery {\n  ...abstract_readingTime @defer(label: \"abstractQuery$defer$abstract_readingTime\")\n  ...abstract_body @defer(label: \"abstractQuery$defer$abstract_body\")\n}\n\nfragment abstract_body on Query {\n  fixturePage(slug: \"relay\") {\n    body\n    id\n  }\n}\n\nfragment abstract_readingTime on Query {\n  node(id: \"Rml4dHVyZVBhZ2U6cmVsYXk\") {\n    __typename\n    ... on FixturePage {\n      readingTime\n    }\n    id\n  }\n}\n"
  }
};
})();

(node as any).hash = "45f745ef34df07b80d0364c3466bb879";

export default node;
