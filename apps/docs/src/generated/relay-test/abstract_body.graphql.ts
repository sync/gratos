/**
 * @generated SignedSource<<9c774102e13b3b21b5b81653d2d743b7>>
 * @lightSyntaxTransform
 */

/* tslint:disable */
/* eslint-disable */
// @ts-nocheck

import type { ReaderFragment } from 'relay-runtime';
import type { FragmentRefs } from "relay-runtime";
export type abstract_body$data = {
  readonly demoPage: {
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

(node as any).hash = "35a64ed3d454d6900fce1261bf23424b";

export default node;
