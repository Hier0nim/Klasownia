import { ValidationError } from "./errors.ts";
import {
  assertDenseList,
  buildPutChange,
  buildRemoveChange,
  cloneJsonValue,
  expectClosedKeys,
  expectObject,
  isRemovableRef,
  refKey,
  requiredReadRefs,
  validateExpectedVersion,
  validateRecordRef,
  validateUuidField,
} from "../classroom/records.ts";
import type {
  RecordChange,
  RecordGuard,
  RecordRef,
  RecoveryChange,
  StoreFence,
  StoreProfile,
  TransactionRequest,
} from "./types.ts";

function invalid(message: string): never {
  throw new ValidationError(message);
}

function expectArray(value: unknown, label: string): readonly unknown[] {
  if (!Array.isArray(value)) {
    invalid(`${label} must be an array.`);
  }
  assertDenseList(value, label);
  return value;
}

function parseUnique<T>(
  values: readonly unknown[],
  label: string,
  parse: (value: unknown, label: string) => T,
  keyOf: (item: T) => string,
  seen: Set<string> = new Set(),
): T[] {
  const result: T[] = [];
  for (let index = 0; index < values.length; index += 1) {
    const item = parse(values[index], `${label}[${index}]`);
    const key = keyOf(item);
    if (seen.has(key)) {
      invalid(`Duplicate target ${key}.`);
    }
    seen.add(key);
    result.push(item);
  }
  return result;
}

function validateTargetAndExpected(
  object: Record<string, unknown>,
  label: string,
): { readonly target: RecordRef; readonly expected: string | "absent" } {
  return {
    target: validateRecordRef(object["target"], `${label}.target`),
    expected: validateExpectedVersion(object["expected"], `${label}.expected`),
  };
}

export function validateGeneration(value: unknown): string {
  return validateUuidField(value, "generation");
}

function validateGuard(value: unknown, label: string): RecordGuard {
  const object = expectObject(value, label);
  expectClosedKeys(object, ["target", "expected"], label);
  return validateTargetAndExpected(object, label);
}

function validateChange(value: unknown, label: string): RecordChange {
  const object = expectObject(value, label);
  const op = object["op"];
  if (op === "put") {
    expectClosedKeys(object, ["op", "target", "expected", "value"], label);
    const { target, expected } = validateTargetAndExpected(object, label);
    return buildPutChange(target, expected, object["value"], `${label}.value`);
  }
  if (op === "remove") {
    expectClosedKeys(object, ["op", "target", "expected"], label);
    const target = validateRecordRef(object["target"], `${label}.target`);
    if (!isRemovableRef(target)) {
      invalid(
        `${label}.target ${target.kind} is a durable slot or retained record and cannot be removed; clear it with a typed value.`,
      );
    }
    const expected = validateUuidField(object["expected"], `${label}.expected`);
    return buildRemoveChange(target, expected);
  }
  invalid(`${label}.op must be "put" or "remove".`);
}

function validateRecoveryChange(value: unknown, label: string): RecoveryChange {
  const object = expectObject(value, label);
  const op = object["op"];
  if (op === "put") {
    expectClosedKeys(object, ["op", "key", "owner", "expected", "value"], label);
    return {
      op,
      key: validateUuidField(object["key"], `${label}.key`),
      owner: validateUuidField(object["owner"], `${label}.owner`),
      expected: validateExpectedVersion(object["expected"], `${label}.expected`),
      value: cloneJsonValue(object["value"], `${label}.value`),
    };
  }
  if (op === "remove") {
    expectClosedKeys(object, ["op", "key", "expected"], label);
    return {
      op,
      key: validateUuidField(object["key"], `${label}.key`),
      expected: validateUuidField(object["expected"], `${label}.expected`),
    };
  }
  invalid(`${label}.op must be "put" or "remove".`);
}

function validateSignal(value: unknown): AbortSignal {
  if (typeof AbortSignal === "undefined" || !(value instanceof AbortSignal)) {
    invalid("signal must be an AbortSignal.");
  }
  return value;
}

export function validateProfile(value: unknown): StoreProfile {
  const object = expectObject(value, "profile");
  const kind = object["kind"];
  if (kind === "unpaired") {
    expectClosedKeys(object, ["kind"], "profile");
    return { kind };
  }
  if (kind === "enrolled") {
    expectClosedKeys(object, ["kind", "workspaceId"], "profile");
    return { kind, workspaceId: validateUuidField(object["workspaceId"], "profile.workspaceId") };
  }
  invalid('profile.kind must be "unpaired" or "enrolled".');
}

export function validateRefs(values: unknown): readonly RecordRef[] {
  return parseUnique(expectArray(values, "refs"), "refs", validateRecordRef, refKey);
}

function validateFenceShape(value: unknown): StoreFence {
  const object = expectObject(value, "fence");
  expectClosedKeys(object, ["generation"], "fence");
  validateUuidField(object["generation"], "fence.generation");
  // Return the original object so the store can authenticate the fence by identity.
  return value as StoreFence;
}

/** Validate untrusted input before checking versions against the database. */
export function prepareTransaction(request: unknown): TransactionRequest {
  const object = expectObject(request, "transaction");
  expectClosedKeys(object, ["fence", "guards", "changes", "recoveries", "signal"], "transaction");
  const fence = validateFenceShape(object["fence"]);
  const seenTargets = new Set<string>();
  const guards = parseUnique(
    expectArray(object["guards"], "guards"),
    "guards",
    validateGuard,
    (guard) => refKey(guard.target),
    seenTargets,
  );
  const changes = parseUnique(
    expectArray(object["changes"], "changes"),
    "changes",
    validateChange,
    (change) => refKey(change.target),
    seenTargets,
  );

  const recoveries: RecoveryChange[] = [];
  const recoveriesValue = object["recoveries"];
  if (recoveriesValue !== undefined) {
    const seenRecoveryKeys = new Set<string>();
    for (const [index, value] of expectArray(recoveriesValue, "recoveries").entries()) {
      const recovery = validateRecoveryChange(value, `recoveries[${index}]`);
      if (seenRecoveryKeys.has(recovery.key)) {
        invalid(`Duplicate recovery key ${recovery.key}.`);
      }
      seenRecoveryKeys.add(recovery.key);
      recoveries.push(recovery);
    }
  }

  if (changes.length === 0 && recoveries.length === 0) {
    invalid("Transaction must include at least one record change or recovery change.");
  }

  const missingGuards: string[] = [];
  const seenMissing = new Set<string>();
  for (const change of changes) {
    for (const dependency of requiredReadRefs(change.target)) {
      const key = refKey(dependency);
      if (seenTargets.has(key) || seenMissing.has(key)) {
        continue;
      }
      seenMissing.add(key);
      missingGuards.push(`${key} required by ${refKey(change.target)}`);
    }
  }
  if (missingGuards.length > 0) {
    invalid(`Missing mandatory read guard(s): ${missingGuards.join("; ")}.`);
  }

  const signalValue = object["signal"];
  const signal = signalValue === undefined ? undefined : validateSignal(signalValue);
  return {
    fence,
    guards,
    changes,
    recoveries,
    ...(signal ? { signal } : {}),
  };
}
