/**
 * @generated SignedSource<<819409005d305890cc1f807f1f6aa652>>
 * @lightSyntaxTransform
 */

/* tslint:disable */
/* eslint-disable */
// @ts-nocheck

import type { ReaderFragment } from 'relay-runtime';
import type { FragmentRefs } from "relay-runtime";
export type abstract_body$data = {
  readonly page: {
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
      "concreteType": "Page",
      "kind": "LinkedField",
      "name": "page",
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
      "storageKey": "page(slug:\"relay\")"
    }
  ],
  "type": "Query",
  "abstractKey": null
};

(node as any).hash = "39e4372c6bffabfed3193d104114bee1";

export default node;
