/**
 * @generated SignedSource<<76a1cb8e38b2657a867816ea73368b61>>
 * @lightSyntaxTransform
 */

/* tslint:disable */
/* eslint-disable */
// @ts-nocheck

import type { ReaderFragment } from 'relay-runtime';
import type { FragmentRefs, Result } from "relay-runtime";
export type fixture_sectionDetail$data = {
  readonly detail: Result<string, unknown>;
  readonly " $fragmentType": "fixture_sectionDetail";
};
export type fixture_sectionDetail$key = {
  readonly " $data"?: fixture_sectionDetail$data;
  readonly " $fragmentSpreads": FragmentRefs<"fixture_sectionDetail">;
};

const node: ReaderFragment = {
  "argumentDefinitions": [],
  "kind": "Fragment",
  "metadata": null,
  "name": "fixture_sectionDetail",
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
  "type": "FixtureSection",
  "abstractKey": null
};

(node as any).hash = "268ab93d190d6d3d39f0af074b31cb4f";

export default node;
