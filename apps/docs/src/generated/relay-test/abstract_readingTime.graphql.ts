/**
 * @generated SignedSource<<3b4d3d38652219691734abfbaed09bd2>>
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
            "value": "RGVtb1BhZ2U6cmVsYXk"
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
            "type": "DemoPage",
            "abstractKey": null
          }
        ],
        "storageKey": "node(id:\"RGVtb1BhZ2U6cmVsYXk\")"
      },
      "to": "RESULT"
    }
  ],
  "type": "Query",
  "abstractKey": null
};

(node as any).hash = "b41f6b30d0812dfc01852da84c95f4c0";

export default node;
