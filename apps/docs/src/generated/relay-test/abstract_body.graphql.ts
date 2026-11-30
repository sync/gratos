/**
 * @generated SignedSource<<b8de6a249eb637f931d32bf71d77f376>>
 * @lightSyntaxTransform
 */

/* tslint:disable */
/* eslint-disable */
// @ts-nocheck

import type { ReaderFragment } from 'relay-runtime';
import type { FragmentRefs } from "relay-runtime";
export type abstract_body$data = {
  readonly fixturePage: {
    readonly body: string | null | undefined;
  } | null | undefined;
  readonly " $fragmentType": "abstract_body";
};
export type abstract_body$key = {
  readonly " $data"?: abstract_body$data;
  readonly " $fragmentSpreads": FragmentRefs<"abstract_body">;
};

const node: ReaderFragment = {
  "argumentDefinitions": [],
  "kind": "Fragment",
  "metadata": null,
  "name": "abstract_body",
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

(node as any).hash = "6fb2f6279afd1d0ba7f50e088cdac331";

export default node;
