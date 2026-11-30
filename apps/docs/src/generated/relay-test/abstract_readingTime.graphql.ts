/**
 * @generated SignedSource<<8431094eff8f54a6bfa9c2f3a73df4a1>>
 * @lightSyntaxTransform
 */

/* tslint:disable */
/* eslint-disable */
// @ts-nocheck

import type { ReaderFragment } from 'relay-runtime';
import type { FragmentRefs, Result } from "relay-runtime";
export type abstract_readingTime$data = {
  readonly node: Result<{
    readonly readingTime?: string;
  }, unknown>;
  readonly " $fragmentType": "abstract_readingTime";
};
export type abstract_readingTime$key = {
  readonly " $data"?: abstract_readingTime$data;
  readonly " $fragmentSpreads": FragmentRefs<"abstract_readingTime">;
};

const node: ReaderFragment = {
  "argumentDefinitions": [],
  "kind": "Fragment",
  "metadata": null,
  "name": "abstract_readingTime",
  "selections": [
    {
      "kind": "CatchField",
      "field": {
        "alias": null,
        "args": [
          {
            "kind": "Literal",
            "name": "id",
            "value": "UGFnZTpyZWxheQ"
          }
        ],
        "concreteType": null,
        "kind": "LinkedField",
        "name": "node",
        "plural": false,
        "selections": [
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
            "type": "Page",
            "abstractKey": null
          }
        ],
        "storageKey": "node(id:\"UGFnZTpyZWxheQ\")"
      },
      "to": "RESULT"
    }
  ],
  "type": "Query",
  "abstractKey": null
};

(node as any).hash = "417249562e7d67a174d651051094e3c6";

export default node;
