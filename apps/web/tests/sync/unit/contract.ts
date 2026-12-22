import type { components } from "../../../src/sync/contract.d.ts";
import type { RecordChange, RecordRef, StoredRecord } from "../../../src/storage/types.ts";

type Schemas = components["schemas"];
type Fits<Expected, Actual extends Expected> = Actual;

/** Compile these checks alongside the generated declarations whenever the API changes. */
export type AddressCompatibility = Fits<Schemas["RecordAddress"], RecordRef>;
export type WriteCompatibility = Fits<Schemas["Change"], RecordChange>;
export type PullCompatibility = Fits<Schemas["Row"], StoredRecord>;

// @ts-expect-error A timer still needs its discriminator.
export type Untagged = Fits<Schemas["RecordAddress"], {}>;
export type MissingGroup = Fits<
  Schemas["RecordAddress"],
  // @ts-expect-error A pupil always belongs to a group.
  { kind: "profile"; participantId: string }
>;
// @ts-expect-error A committed cursor is a JSON number.
export type StringCursor = Fits<Schemas["Receipt"]["cursor"], string>;
export type MissingOperation = Fits<
  Schemas["Change"],
  // @ts-expect-error A write requires an operation.
  { target: { kind: "timer" }; expected: string }
>;
