/**
 * @generated SignedSource<<99de64e499f3499ee9a457caf6ef3365>>
 * @lightSyntaxTransform
 */

/* tslint:disable */
/* eslint-disable */
// @ts-nocheck

import type { ReaderFragment } from 'relay-runtime';
import type { FragmentRefs } from "relay-runtime";
export type page_readingTime$data = {
  readonly readingTime: string | null | undefined;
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
      "alias": null,
      "args": null,
      "kind": "ScalarField",
      "name": "readingTime",
      "storageKey": null
    }
  ],
  "type": "Page",
  "abstractKey": null
};

(node as any).hash = "24247a510b2edc9704f6dd5b6585d33c";

export default node;
