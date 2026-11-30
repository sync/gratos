/**
 * @generated SignedSource<<71740d3b62e2a85e44640f2da0ea5633>>
 * @lightSyntaxTransform
 */

/* tslint:disable */
/* eslint-disable */
// @ts-nocheck

import type { ReaderFragment } from 'relay-runtime';
import type { FragmentRefs } from "relay-runtime";
export type siblings_body$data = {
  readonly fixturePage: {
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
      "concreteType": "FixturePage",
      "kind": "LinkedField",
      "name": "fixturePage",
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
      "storageKey": "fixturePage(slug:\"relay\")"
    }
  ],
  "type": "Query",
  "abstractKey": null
};

(node as any).hash = "9f52b9352e5bf7cd4870bffbbc116a2f";

export default node;
