/**
 * @generated SignedSource<<7a3db949f72dd7ad0bf13da563d2b539>>
 * @lightSyntaxTransform
 */

/* tslint:disable */
/* eslint-disable */
// @ts-nocheck

import type { ReaderFragment } from 'relay-runtime';
import type { FragmentRefs, Result } from "relay-runtime";
export type siblings_readingTime$data = {
  readonly fixturePage: {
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
      "concreteType": "FixturePage",
      "kind": "LinkedField",
      "name": "fixturePage",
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
      "storageKey": "fixturePage(slug:\"relay\")"
    }
  ],
  "type": "Query",
  "abstractKey": null
};

(node as any).hash = "ddd17d77cd5ceea35f0dbaf29c68e9da";

export default node;
