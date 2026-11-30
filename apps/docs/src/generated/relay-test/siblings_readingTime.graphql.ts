/**
 * @generated SignedSource<<aac218688feddf60b105ef7b6532e07e>>
 * @lightSyntaxTransform
 */

/* tslint:disable */
/* eslint-disable */
// @ts-nocheck

import type { ReaderFragment } from 'relay-runtime';
import type { FragmentRefs, Result } from "relay-runtime";
export type siblings_readingTime$data = {
  readonly page: {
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
      "concreteType": "Page",
      "kind": "LinkedField",
      "name": "page",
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
      "storageKey": "page(slug:\"relay\")"
    }
  ],
  "type": "Query",
  "abstractKey": null
};

(node as any).hash = "884f9304e32cd9b9f63df76616b91a83";

export default node;
