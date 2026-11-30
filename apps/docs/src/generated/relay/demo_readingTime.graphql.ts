/**
 * @generated SignedSource<<97d669f91fda357390f460a99f02e2d8>>
 * @lightSyntaxTransform
 */

/* tslint:disable */
/* eslint-disable */
// @ts-nocheck

import type { ReaderFragment } from 'relay-runtime';
import type { FragmentRefs, Result } from "relay-runtime";
export type demo_readingTime$data = {
  readonly readingTime: Result<string, unknown>;
  readonly " $fragmentType": "demo_readingTime";
};
export type demo_readingTime$key = {
  readonly " $data"?: demo_readingTime$data;
  readonly " $fragmentSpreads": FragmentRefs<"demo_readingTime">;
};

const node: ReaderFragment = {
  "argumentDefinitions": [],
  "kind": "Fragment",
  "metadata": null,
  "name": "demo_readingTime",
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
  "type": "DemoPage",
  "abstractKey": null
};

(node as any).hash = "e1ade1c7a1400fef64fcc8987176d3f9";

export default node;
