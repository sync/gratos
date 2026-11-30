/**
 * @generated SignedSource<<ed9087516d16d4610c846032a9dccc0c>>
 * @lightSyntaxTransform
 */

/* tslint:disable */
/* eslint-disable */
// @ts-nocheck

import type { ReaderFragment } from 'relay-runtime';
import type { FragmentRefs } from "relay-runtime";
export type page_resolver$data = {
  readonly resolver: {
    readonly file: string | null | undefined;
    readonly id: string | null | undefined;
    readonly sdlFile: string | null | undefined;
    readonly sdlHtml: string | null | undefined;
    readonly typescriptHtml: string | null | undefined;
  } | null | undefined;
  readonly " $fragmentType": "page_resolver";
};
export type page_resolver$key = {
  readonly " $data"?: page_resolver$data;
  readonly " $fragmentSpreads": FragmentRefs<"page_resolver">;
};

const node: ReaderFragment = {
  "argumentDefinitions": [],
  "kind": "Fragment",
  "metadata": null,
  "name": "page_resolver",
  "selections": [
    {
      "alias": null,
      "args": null,
      "concreteType": "CodeSample",
      "kind": "LinkedField",
      "name": "resolver",
      "plural": false,
      "selections": [
        {
          "alias": null,
          "args": null,
          "kind": "ScalarField",
          "name": "id",
          "storageKey": null
        },
        {
          "alias": null,
          "args": null,
          "kind": "ScalarField",
          "name": "file",
          "storageKey": null
        },
        {
          "alias": null,
          "args": null,
          "kind": "ScalarField",
          "name": "typescriptHtml",
          "storageKey": null
        },
        {
          "alias": null,
          "args": null,
          "kind": "ScalarField",
          "name": "sdlFile",
          "storageKey": null
        },
        {
          "alias": null,
          "args": null,
          "kind": "ScalarField",
          "name": "sdlHtml",
          "storageKey": null
        }
      ],
      "storageKey": null
    }
  ],
  "type": "Page",
  "abstractKey": null
};

(node as any).hash = "1838a1d32bc2fc944f127eb96f7277e6";

export default node;
