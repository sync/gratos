import { Kind } from "../../graphql/ast.ts";
import type {
  DefinitionNode,
  DocumentNode,
  FieldDefinitionNode,
  TypeNode,
} from "../../graphql/ast.ts";
import type { DiagnosticWithLocation } from "#typescript";

import { subscriptionFieldNotAsyncIterable } from "../Errors.ts";
import {
  effectOnSubscription,
  streamInSubscriptionEvent,
  streamOutsideSubscription,
} from "../fieldErrors.ts";
import { gqlErr } from "../utils/DiagnosticError.ts";
import type { DiagnosticsResult } from "../utils/DiagnosticError.ts";
import { err, ok } from "../utils/Result.ts";

function streamIn(type: TypeNode): TypeNode | undefined {
  while (type.kind !== Kind.NAMED_TYPE) {
    if (type.kind === Kind.LIST_TYPE && type.isEffectStream) {
      return type;
    }
    type = type.type;
  }
  return undefined;
}

/** Check original types in a single pass, retaining diagnostic priority across the
 * whole document. Only subscription fields change, before default nullability. */
export function validateFields(doc: DocumentNode): DiagnosticsResult<DocumentNode> {
  const streams: Array<DiagnosticWithLocation> = [];
  const subscriptions: Array<DiagnosticWithLocation> = [];
  // Interface fields may be shared by many implementations. Each rule reports a node once,
  // except for missing AsyncIterable sources, which are reported per occurrence.
  const streamNodes = new Set<TypeNode>();
  let definitions: Array<DefinitionNode> | undefined;

  for (let index = 0; index < doc.definitions.length; index++) {
    const definition = doc.definitions[index];
    if (
      definition.kind !== Kind.OBJECT_TYPE_DEFINITION &&
      definition.kind !== Kind.OBJECT_TYPE_EXTENSION &&
      definition.kind !== Kind.INTERFACE_TYPE_DEFINITION &&
      definition.kind !== Kind.INTERFACE_TYPE_EXTENSION
    ) {
      continue;
    }
    if (!definition.fields) {
      continue;
    }
    const subscription = definition.name.value === "Subscription";
    const events: Array<FieldDefinitionNode> | undefined = subscription ? [] : undefined;
    for (const field of definition.fields) {
      const { type, returnsEffect } = field;
      const source = type.kind === Kind.NON_NULL_TYPE ? type.type : type;
      const event = subscription && source.kind === Kind.LIST_TYPE ? source.type : undefined;
      const invalid = subscription
        ? returnsEffect
          ? type
          : event && streamIn(event)
        : streamIn(source);
      if (invalid !== undefined && !streamNodes.has(invalid)) {
        streamNodes.add(invalid);
        streams.push(
          gqlErr(
            invalid,
            !subscription
              ? streamOutsideSubscription()
              : returnsEffect
                ? effectOnSubscription()
                : streamInSubscriptionEvent(),
          ),
        );
      }
      if (streams.length) {
        continue;
      }

      if (events) {
        if (source.kind !== Kind.LIST_TYPE || !source.isAsyncIterable) {
          subscriptions.push(gqlErr(type, subscriptionFieldNotAsyncIterable()));
        } else {
          // A nullable source or a nullable item makes the event nullable.
          const item = source.type;
          events.push({
            ...field,
            type:
              type.kind !== Kind.NON_NULL_TYPE && item.kind === Kind.NON_NULL_TYPE
                ? item.type
                : item,
          });
        }
      }
    }
    if (events) {
      definitions ??= [...doc.definitions];
      definitions[index] = { ...definition, fields: events };
    }
  }
  for (const errors of [streams, subscriptions]) {
    if (errors.length) {
      return err(errors);
    }
  }
  return ok(definitions ? { ...doc, definitions } : doc);
}
