/**
 * @generated SignedSource<<557722fba13194e75fe04d1557f14590>>
 * @lightSyntaxTransform
 */

/* tslint:disable */
/* eslint-disable */
// @ts-nocheck

import type { ConcreteRequest } from 'relay-runtime';
import type { FragmentRefs } from "relay-runtime";
export type inParentQuery$variables = Record<PropertyKey, never>;
export type inParentQuery$data = {
  readonly fixturePage: {
    readonly title: string | null | undefined;
    readonly " $fragmentSpreads": FragmentRefs<"inParent_title">;
  } | null | undefined;
};
export type inParentQuery = {
  response: inParentQuery$data;
  variables: inParentQuery$variables;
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
  "name": "title",
  "storageKey": null
};
return {
  "fragment": {
    "argumentDefinitions": [],
    "kind": "Fragment",
    "metadata": null,
    "name": "inParentQuery",
    "selections": [
      {
        "alias": null,
        "args": (v0/*:: as any*/),
        "concreteType": "FixturePage",
        "kind": "LinkedField",
        "name": "fixturePage",
        "plural": false,
        "selections": [
          (v1/*:: as any*/),
          {
            "kind": "Defer",
            "selections": [
              {
                "args": null,
                "kind": "FragmentSpread",
                "name": "inParent_title"
              }
            ]
          }
        ],
        "storageKey": "fixturePage(slug:\"relay\")"
      }
    ],
    "type": "Query",
    "abstractKey": null
  },
  "kind": "Request",
  "operation": {
    "argumentDefinitions": [],
    "kind": "Operation",
    "name": "inParentQuery",
    "selections": [
      {
        "alias": null,
        "args": (v0/*:: as any*/),
        "concreteType": "FixturePage",
        "kind": "LinkedField",
        "name": "fixturePage",
        "plural": false,
        "selections": [
          (v1/*:: as any*/),
          {
            "if": null,
            "kind": "Defer",
            "label": "inParentQuery$defer$inParent_title",
            "selections": [
              (v1/*:: as any*/)
            ]
          },
          {
            "alias": null,
            "args": null,
            "kind": "ScalarField",
            "name": "id",
            "storageKey": null
          }
        ],
        "storageKey": "fixturePage(slug:\"relay\")"
      }
    ]
  },
  "params": {
    "cacheID": "e840bd1d147db8988eea93725fba0728",
    "id": null,
    "metadata": {},
    "name": "inParentQuery",
    "operationKind": "query",
    "text": "query inParentQuery {\n  fixturePage(slug: \"relay\") {\n    title\n    ...inParent_title @defer(label: \"inParentQuery$defer$inParent_title\")\n    id\n  }\n}\n\nfragment inParent_title on FixturePage {\n  title\n}\n"
  }
};
})();

(node as any).hash = "47b50f90ea403ae17ae019df09f0011d";

export default node;
