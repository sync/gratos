/**
 * @generated SignedSource<<61f28cf063898b9c9fdc5b2339660271>>
 * @lightSyntaxTransform
 */

/* tslint:disable */
/* eslint-disable */
// @ts-nocheck

import type { ReaderFragment } from 'relay-runtime';
import type { FragmentRefs, Result } from "relay-runtime";
export type page_readingTime$data = {
  readonly readingTime: Result<string, unknown>;
  readonly " $fragmentType": "page_readingTime";
};
export type page_readingTime$key = {
  readonly " $data"?: page_readingTime$data;
  readonly " $fragmentSpreads": FragmentRefs<"page_readingTime">;
};

const node: ReaderFragment = {
  "argumentDefinitions": [],
  "kind": "Fragment",
  "metadata": null,
  "name": "page_readingTime",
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
  "type": "Page",
  "abstractKey": null
};

(node as any).hash = "ebf9d907a4928d201c29fcc515924003";

export default node;
