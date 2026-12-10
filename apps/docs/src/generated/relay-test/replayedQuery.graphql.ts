/**
 * @generated SignedSource<<1fbe0d9c98821f8348d6c68bbac53a05>>
 * @lightSyntaxTransform
 */

/* tslint:disable */
/* eslint-disable */
// @ts-nocheck

import type { ConcreteRequest } from 'relay-runtime';
import type { FragmentRefs, Result } from "relay-runtime";
export type replayedQuery$variables = Record<PropertyKey, never>;
export type replayedQuery$data = {
  readonly fixturePage: {
    readonly readingTime: Result<string, unknown>;
    readonly " $fragmentSpreads": FragmentRefs<"replayed_time">;
  } | null | undefined;
};
export type replayedQuery = {
  response: replayedQuery$data;
  variables: replayedQuery$variables;
};

const node: ConcreteRequest = (function(){
var v0 = [
  {
    "kind": "Literal",
    "name": "slug",
    "value": "relay"
  }
],
v1 = {
  "alias": null,
  "args": null,
  "kind": "ScalarField",
  "name": "readingTime",
  "storageKey": null
};
return {
  "fragment": {
    "argumentDefinitions": [],
    "kind": "Fragment",
    "metadata": null,
    "name": "replayedQuery",
    "selections": [
      {
        "alias": null,
        "args": (v0/*:: as any*/),
        "concreteType": "FixturePage",
        "kind": "LinkedField",
        "name": "fixturePage",
        "plural": false,
        "selections": [
          {
            "kind": "CatchField",
            "field": (v1/*:: as any*/),
            "to": "RESULT"
          },
          {
            "kind": "Defer",
            "selections": [
              {
                "args": null,
                "kind": "FragmentSpread",
                "name": "replayed_time"
              }
            ]
          }
        ],
        "storageKey": "fixturePage(slug:\"relay\")"
      }
    ],
    "type": "Query",
    "abstractKey": null
  },
  "kind": "Request",
  "operation": {
    "argumentDefinitions": [],
    "kind": "Operation",
    "name": "replayedQuery",
    "selections": [
      {
        "alias": null,
        "args": (v0/*:: as any*/),
        "concreteType": "FixturePage",
        "kind": "LinkedField",
        "name": "fixturePage",
        "plural": false,
        "selections": [
          (v1/*:: as any*/),
          {
            "if": null,
            "kind": "Defer",
            "label": "replayedQuery$defer$replayed_time",
            "selections": [
              (v1/*:: as any*/),
              {
                "alias": null,
                "args": null,
                "kind": "ScalarField",
                "name": "title",
                "storageKey": null
              }
            ]
          },
          {
            "alias": null,
            "args": null,
            "kind": "ScalarField",
            "name": "id",
            "storageKey": null
          }
        ],
        "storageKey": "fixturePage(slug:\"relay\")"
      }
    ]
  },
  "params": {
    "cacheID": "205f161f25d06408764317ba964ed742",
    "id": null,
    "metadata": {},
    "name": "replayedQuery",
    "operationKind": "query",
    "text": "query replayedQuery {\n  fixturePage(slug: \"relay\") {\n    readingTime\n    ...replayed_time @defer(label: \"replayedQuery$defer$replayed_time\")\n    id\n  }\n}\n\nfragment replayed_time on FixturePage {\n  readingTime\n  title\n}\n"
  }
};
})();

(node as any).hash = "ed46ccae77a3a1d0e94cd6f27062d16b";

export default node;
