/**
 * @generated SignedSource<<b861234e15e1593e2c20f6995bd5b24e>>
 * @lightSyntaxTransform
 */

/* tslint:disable */
/* eslint-disable */
// @ts-nocheck

import type { ReaderFragment } from 'relay-runtime';
import type { FragmentRefs, Result } from "relay-runtime";
export type replayed_time$data = {
  readonly readingTime: Result<string, unknown>;
  readonly title: string | null | undefined;
  readonly " $fragmentType": "replayed_time";
};
export type replayed_time$key = {
  readonly " $data"?: replayed_time$data;
  readonly " $fragmentSpreads": FragmentRefs<"replayed_time">;
};

const node: ReaderFragment = {
  "argumentDefinitions": [],
  "kind": "Fragment",
  "metadata": null,
  "name": "replayed_time",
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
    },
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

(node as any).hash = "58a4c3abb8b7dd6caa87d41f0d59b90d";

export default node;
