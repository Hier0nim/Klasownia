import type { CurrentVersion, ExpectedVersion, RecordRef } from "./types.ts";

export class StoreClosedError extends Error {
  readonly code = "closed";

  constructor() {
    super("The local store is closed.");
    this.name = "StoreClosedError";
  }
}

export class StoreFenceError extends Error {
  readonly code = "fence";

  constructor(message = "The observation belongs to another store profile or handle.") {
    super(message);
    this.name = "StoreFenceError";
  }
}

export class GenerationMismatchError extends Error {
  readonly code = "generation";

  constructor(message = "The database generation does not match the store fence.") {
    super(message);
    this.name = "GenerationMismatchError";
  }
}

export class ValidationError extends Error {
  readonly code = "validation";

  constructor(message: string) {
    super(message);
    this.name = "ValidationError";
  }
}

export class TransactionAbortedError extends Error {
  readonly code = "aborted";

  constructor() {
    super("The transaction was cancelled before commit.");
    this.name = "TransactionAbortedError";
  }
}

export interface GuardIssue {
  readonly target: RecordRef;
  readonly expected: ExpectedVersion;
  readonly current: CurrentVersion;
}

export class GuardConflictError extends Error {
  readonly code = "conflict";
  readonly issues: readonly GuardIssue[];

  constructor(issues: readonly GuardIssue[]) {
    super("One or more observed versions no longer match.");
    this.name = "GuardConflictError";
    this.issues = issues;
  }
}

export interface RecoveryConflict {
  readonly key: string;
  readonly expected: ExpectedVersion;
  readonly current: CurrentVersion;
}

export class RecoveryConflictError extends Error {
  readonly code = "conflict";
  readonly issue: RecoveryConflict;

  constructor(issue: RecoveryConflict) {
    super("The recovery entry version no longer matches.");
    this.name = "RecoveryConflictError";
    this.issue = issue;
  }
}

export class PendingBatchConflictError extends Error {
  readonly code = "pendingConflict";
  readonly batchId: string;

  constructor(batchId: string) {
    super(`Batch ${batchId} has already been committed and cannot be reused.`);
    this.name = "PendingBatchConflictError";
    this.batchId = batchId;
  }
}
