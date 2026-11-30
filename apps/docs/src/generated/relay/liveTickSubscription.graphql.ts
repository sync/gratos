/**
 * @generated SignedSource<<150f9fd2888031a9aa576a4f3ed8af78>>
 * @relayHash f954a87dac86f0be67ff3d3d3e916f6c
 * @lightSyntaxTransform
 */

/* tslint:disable */
/* eslint-disable */
// @ts-nocheck

// @relayRequestID 025f00e7e1873f74575f2c66bf5898605a182ecc0fc147e87d0a5af58475a56f

import type { ConcreteRequest } from 'relay-runtime';
export type liveTickSubscription$variables = {
  count: number;
  everyMs: number;
};
export type liveTickSubscription$data = {
  readonly tick: {
    readonly n: number | null | undefined;
    readonly of: number | null | undefined;
  } | null | undefined;
};
export type liveTickSubscription = {
  response: liveTickSubscription$data;
  variables: liveTickSubscription$variables;
};

const node: ConcreteRequest = (function(){
var v0 = [
  {
    "defaultValue": null,
    "kind": "LocalArgument",
    "name": "count"
  },
  {
    "defaultValue": null,
    "kind": "LocalArgument",
    "name": "everyMs"
  }
],
v1 = [
  {
    "alias": null,
    "args": [
      {
        "kind": "Variable",
        "name": "count",
        "variableName": "count"
      },
      {
        "kind": "Variable",
        "name": "everyMs",
        "variableName": "everyMs"
      }
    ],
    "concreteType": "Tick",
    "kind": "LinkedField",
    "name": "tick",
    "plural": false,
    "selections": [
      {
        "alias": null,
        "args": null,
        "kind": "ScalarField",
        "name": "n",
        "storageKey": null
      },
      {
        "alias": null,
        "args": null,
        "kind": "ScalarField",
        "name": "of",
        "storageKey": null
      }
    ],
    "storageKey": null
  }
];
return {
  "fragment": {
    "argumentDefinitions": (v0/*:: as any*/),
    "kind": "Fragment",
    "metadata": null,
    "name": "liveTickSubscription",
    "selections": (v1/*:: as any*/),
    "type": "Subscription",
    "abstractKey": null
  },
  "kind": "Request",
  "operation": {
    "argumentDefinitions": (v0/*:: as any*/),
    "kind": "Operation",
    "name": "liveTickSubscription",
    "selections": (v1/*:: as any*/)
  },
  "params": {
    "id": "025f00e7e1873f74575f2c66bf5898605a182ecc0fc147e87d0a5af58475a56f",
    "metadata": {},
    "name": "liveTickSubscription",
    "operationKind": "subscription",
    "text": null
  }
};
})();

(node as any).hash = "f009afc87aae4e78dfb793db75133c2f";

export default node;
