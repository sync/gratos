/**
 * @generated SignedSource<<09800f3192daa09eaf5a034dc7b674b5>>
 * @lightSyntaxTransform
 */

/* tslint:disable */
/* eslint-disable */
// @ts-nocheck

import type { ReaderFragment } from 'relay-runtime';
import type { FragmentRefs, Result } from "relay-runtime";
export type page_sectionDetail$data = {
  readonly detail: Result<string, unknown>;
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
      "kind": "CatchField",
      "field": {
        "alias": null,
        "args": null,
        "kind": "ScalarField",
        "name": "detail",
        "storageKey": null
      },
      "to": "RESULT"
    }
  ],
  "type": "Section",
  "abstractKey": null
};

(node as any).hash = "ed4485872d5b39a0e5d03b9e761fdee9";

export default node;
