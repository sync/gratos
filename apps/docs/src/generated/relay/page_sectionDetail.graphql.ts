/**
 * @generated SignedSource<<21dd807d12559fe2be3d269eccb47e80>>
 * @lightSyntaxTransform
 */

/* tslint:disable */
/* eslint-disable */
// @ts-nocheck

import type { ReaderFragment } from 'relay-runtime';
import type { FragmentRefs } from "relay-runtime";
export type page_sectionDetail$data = {
  readonly detail: string | null | undefined;
  readonly " $fragmentType": "page_sectionDetail";
};
export type page_sectionDetail$key = {
  readonly " $data"?: page_sectionDetail$data;
  readonly " $fragmentSpreads": FragmentRefs<"page_sectionDetail">;
};

const node: ReaderFragment = {
  "argumentDefinitions": [],
  "kind": "Fragment",
  "metadata": null,
  "name": "page_sectionDetail",
  "selections": [
    {
      "alias": null,
      "args": null,
      "kind": "ScalarField",
      "name": "detail",
      "storageKey": null
    }
  ],
  "type": "Section",
  "abstractKey": null
};

(node as any).hash = "84c41b6fed2a8118862cc1cfa9fa70df";

export default node;
