/**
 * @generated SignedSource<<5ed32aa91b82160f7dc95bfad3ef6d15>>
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
            "value": "Rml4dHVyZVBhZ2U6cmVsYXk"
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
            "type": "FixturePage",
            "abstractKey": null
          }
        ],
        "storageKey": "node(id:\"Rml4dHVyZVBhZ2U6cmVsYXk\")"
      },
      "to": "RESULT"
    }
  ],
  "type": "Query",
  "abstractKey": null
};

(node as any).hash = "e530c0d5c082f1ef69bf58ff8f7b326e";

export default node;
