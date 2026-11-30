/**
 * @generated SignedSource<<e1daf5978d909e1d0f8f263e8cf24fa3>>
 * @lightSyntaxTransform
 */

/* tslint:disable */
/* eslint-disable */
// @ts-nocheck

import type { ReaderFragment } from 'relay-runtime';
import type { FragmentRefs } from "relay-runtime";
export type siblings_body$data = {
  readonly demoPage: {
    readonly body: string | null | undefined;
  } | null | undefined;
  readonly " $fragmentType": "siblings_body";
};
export type siblings_body$key = {
  readonly " $data"?: siblings_body$data;
  readonly " $fragmentSpreads": FragmentRefs<"siblings_body">;
};

const node: ReaderFragment = {
  "argumentDefinitions": [],
  "kind": "Fragment",
  "metadata": null,
  "name": "siblings_body",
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
          "alias": null,
          "args": null,
          "kind": "ScalarField",
          "name": "body",
          "storageKey": null
        }
      ],
      "storageKey": "demoPage(slug:\"relay\")"
    }
  ],
  "type": "Query",
  "abstractKey": null
};

(node as any).hash = "1d4cc87732b0abcc0f8de071f5edef7b";

export default node;
