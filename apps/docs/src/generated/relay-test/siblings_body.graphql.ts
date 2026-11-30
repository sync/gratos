/**
 * @generated SignedSource<<6059c42f288401c75acc267257680448>>
 * @lightSyntaxTransform
 */

/* tslint:disable */
/* eslint-disable */
// @ts-nocheck

import type { ReaderFragment } from 'relay-runtime';
import type { FragmentRefs } from "relay-runtime";
export type siblings_body$data = {
  readonly page: {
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

(node as any).hash = "37837761613eac84284852422a52804c";

export default node;
