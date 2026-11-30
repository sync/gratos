/**
 * @generated SignedSource<<58c232f11d28c157eabc3817347eef71>>
 * @lightSyntaxTransform
 */

/* tslint:disable */
/* eslint-disable */
// @ts-nocheck

import type { ReaderFragment } from 'relay-runtime';
import type { FragmentRefs, Result } from "relay-runtime";
export type siblings_readingTime$data = {
  readonly demoPage: {
    readonly readingTime: Result<string, unknown>;
  } | null | undefined;
  readonly " $fragmentType": "siblings_readingTime";
};
export type siblings_readingTime$key = {
  readonly " $data"?: siblings_readingTime$data;
  readonly " $fragmentSpreads": FragmentRefs<"siblings_readingTime">;
};

const node: ReaderFragment = {
  "argumentDefinitions": [],
  "kind": "Fragment",
  "metadata": null,
  "name": "siblings_readingTime",
  "selections": [
    {
      "alias": null,
      "args": [
        {
          "kind": "Literal",
          "name": "slug",
          "value": "relay"
        }
      ],
      "concreteType": "DemoPage",
      "kind": "LinkedField",
      "name": "demoPage",
      "plural": false,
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
      "storageKey": "demoPage(slug:\"relay\")"
    }
  ],
  "type": "Query",
  "abstractKey": null
};

(node as any).hash = "8f932f183e79a75fd47517ed8f0de9f2";

export default node;
