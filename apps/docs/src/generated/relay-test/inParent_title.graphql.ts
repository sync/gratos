/**
 * @generated SignedSource<<9207cd3ecf4b07fc416137f188ad278a>>
 * @lightSyntaxTransform
 */

/* tslint:disable */
/* eslint-disable */
// @ts-nocheck

import type { ReaderFragment } from 'relay-runtime';
import type { FragmentRefs } from "relay-runtime";
export type inParent_title$data = {
  readonly title: string | null | undefined;
  readonly " $fragmentType": "inParent_title";
};
export type inParent_title$key = {
  readonly " $data"?: inParent_title$data;
  readonly " $fragmentSpreads": FragmentRefs<"inParent_title">;
};

const node: ReaderFragment = {
  "argumentDefinitions": [],
  "kind": "Fragment",
  "metadata": null,
  "name": "inParent_title",
  "selections": [
    {
      "alias": null,
      "args": null,
      "kind": "ScalarField",
      "name": "title",
      "storageKey": null
    }
  ],
  "type": "FixturePage",
  "abstractKey": null
};

(node as any).hash = "ab12211042f0d72538f200cfa8a66c6f";

export default node;
