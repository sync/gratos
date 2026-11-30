/**
 * @generated SignedSource<<64692dbe34a5d8938642b08a7fd7d003>>
 * @lightSyntaxTransform
 */

/* tslint:disable */
/* eslint-disable */
// @ts-nocheck

import type { ReaderFragment } from 'relay-runtime';
import type { FragmentRefs, Result } from "relay-runtime";
export type demo_sectionDetail$data = {
  readonly detail: Result<string, unknown>;
  readonly " $fragmentType": "demo_sectionDetail";
};
export type demo_sectionDetail$key = {
  readonly " $data"?: demo_sectionDetail$data;
  readonly " $fragmentSpreads": FragmentRefs<"demo_sectionDetail">;
};

const node: ReaderFragment = {
  "argumentDefinitions": [],
  "kind": "Fragment",
  "metadata": null,
  "name": "demo_sectionDetail",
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
  "type": "DemoSection",
  "abstractKey": null
};

(node as any).hash = "8703daad7ca5102d874bec7c4f42a09c";

export default node;
