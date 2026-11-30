/**
 * @generated SignedSource<<7f9ad03cb5b46fc9594e464d330a7938>>
 * @relayHash a8977d5701fecae6f885b1064a0c1008
 * @lightSyntaxTransform
 */

/* tslint:disable */
/* eslint-disable */
// @ts-nocheck

// @relayRequestID bc9f8ed9ed5bcfac9dae0c0b5723ba6034864038bd987eb87cd01bfbe7fbfc27

import type { ConcreteRequest } from 'relay-runtime';
export type SearchStage = "FULL_TEXT" | "RANKED" | "TITLES" | "%future added value";
export type searchPaletteSubscription$variables = {
  query: string;
};
export type searchPaletteSubscription$data = {
  readonly search: {
    readonly hits: ReadonlyArray<{
      readonly pageTitle: string | null | undefined;
      readonly section: string | null | undefined;
      readonly snippet: string | null | undefined;
      readonly title: string | null | undefined;
      readonly url: string | null | undefined;
    }> | null | undefined;
    readonly query: string | null | undefined;
    readonly stage: SearchStage | null | undefined;
  } | null | undefined;
};
export type searchPaletteSubscription = {
  response: searchPaletteSubscription$data;
  variables: searchPaletteSubscription$variables;
};

const node: ConcreteRequest = (function(){
var v0 = [
  {
    "defaultValue": null,
    "kind": "LocalArgument",
    "name": "query"
  }
],
v1 = [
  {
    "alias": null,
    "args": [
      {
        "kind": "Variable",
        "name": "query",
        "variableName": "query"
      }
    ],
    "concreteType": "SearchResults",
    "kind": "LinkedField",
    "name": "search",
    "plural": false,
    "selections": [
      {
        "alias": null,
        "args": null,
        "kind": "ScalarField",
        "name": "query",
        "storageKey": null
      },
      {
        "alias": null,
        "args": null,
        "kind": "ScalarField",
        "name": "stage",
        "storageKey": null
      },
      {
        "alias": null,
        "args": null,
        "concreteType": "SearchHit",
        "kind": "LinkedField",
        "name": "hits",
        "plural": true,
        "selections": [
          {
            "alias": null,
            "args": null,
            "kind": "ScalarField",
            "name": "title",
            "storageKey": null
          },
          {
            "alias": null,
            "args": null,
            "kind": "ScalarField",
            "name": "pageTitle",
            "storageKey": null
          },
          {
            "alias": null,
            "args": null,
            "kind": "ScalarField",
            "name": "section",
            "storageKey": null
          },
          {
            "alias": null,
            "args": null,
            "kind": "ScalarField",
            "name": "url",
            "storageKey": null
          },
          {
            "alias": null,
            "args": null,
            "kind": "ScalarField",
            "name": "snippet",
            "storageKey": null
          }
        ],
        "storageKey": null
      }
    ],
    "storageKey": null
  }
];
return {
  "fragment": {
    "argumentDefinitions": (v0/*:: as any*/),
    "kind": "Fragment",
    "metadata": null,
    "name": "searchPaletteSubscription",
    "selections": (v1/*:: as any*/),
    "type": "Subscription",
    "abstractKey": null
  },
  "kind": "Request",
  "operation": {
    "argumentDefinitions": (v0/*:: as any*/),
    "kind": "Operation",
    "name": "searchPaletteSubscription",
    "selections": (v1/*:: as any*/)
  },
  "params": {
    "id": "bc9f8ed9ed5bcfac9dae0c0b5723ba6034864038bd987eb87cd01bfbe7fbfc27",
    "metadata": {},
    "name": "searchPaletteSubscription",
    "operationKind": "subscription",
    "text": null
  }
};
})();

(node as any).hash = "619b0c534c9894f4afeb6e6ccc2a10ed";

export default node;
