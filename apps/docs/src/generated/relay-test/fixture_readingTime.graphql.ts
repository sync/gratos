/**
 * @generated SignedSource<<0c80a4e507fb734be8d8ccc440567800>>
 * @lightSyntaxTransform
 */

/* tslint:disable */
/* eslint-disable */
// @ts-nocheck

import type { ReaderFragment } from 'relay-runtime';
import type { FragmentRefs, Result } from "relay-runtime";
export type fixture_readingTime$data = {
  readonly readingTime: Result<string, unknown>;
  readonly " $fragmentType": "fixture_readingTime";
};
export type fixture_readingTime$key = {
  readonly " $data"?: fixture_readingTime$data;
  readonly " $fragmentSpreads": FragmentRefs<"fixture_readingTime">;
};

const node: ReaderFragment = {
  "argumentDefinitions": [],
  "kind": "Fragment",
  "metadata": null,
  "name": "fixture_readingTime",
  "selections": [
    {
      "kind": "CatchField",
      "field": {
        "alias": null,
        "args": null,
        "kind": "ScalarField",
        "name": "readingTime",
        "storageKey": null
      },
      "to": "RESULT"
    }
  ],
  "type": "FixturePage",
  "abstractKey": null
};

(node as any).hash = "1a33c76f2294b89e3495fb7da878387e";

export default node;
