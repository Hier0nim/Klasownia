import * as v from "valibot";
import {
  assembleDocuments,
  sameJson,
  splitDocuments,
  type TeachingDocument,
} from "./teaching-documents.ts";
import { parseSavedJson, record } from "./workspace-data.ts";

/** A browser save belongs to one workspace and cannot follow a server restore. */
export interface Binding {
  workspaceId: string;
  generation: number;
}

/** Last complete pull. Local edits never advance these counters. */
export interface ServerBase extends Binding {
  cursor: number;
  documentCount: number;
}

export type DocumentEdit = Omit<TeachingDocument, "revision"> | { key: string; deleted: true };

/** Ordered by local commit, not a wire request. Earlier edits may still await server revisions. */
export interface PendingBatch extends Binding {
  localRevision: number;
  mutationId: string;
  baseCursor: number;
  changes: (DocumentEdit & { baseRevision: number })[];
}

const counter = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
const scope = {
  workspaceId: v.pipe(
    v.string(),
    v.uuid(),
    v.notValue("00000000-0000-0000-0000-000000000000"),
    v.toLowerCase(),
  ),
  generation: counter,
};

/** Copy only the expected identifiers before opening IndexedDB. */
export function parseBinding(input: Binding): Binding {
  return v.parse(v.object(scope), input);
}

/** Never adopt a different workspace or generation in an existing tab. */
function checkBinding(expected: Binding, actual: Binding) {
  if (actual.workspaceId !== expected.workspaceId || actual.generation !== expected.generation)
    throw new Error("Workspace binding mismatch");
}

/** An incomplete baseline must not turn a missing row into a new key. */
export function checkServerBase(
  binding: Binding,
  base: ServerBase | undefined,
  documentCount: number,
) {
  if (
    !base ||
    !v.is(counter, base.cursor) ||
    !base.cursor ||
    !documentCount ||
    base.documentCount !== documentCount
  )
    throw new Error("Missing or invalid server baseline");
  checkBinding(binding, base);
  return base;
}

/** Accept a complete live set only. Preserve its exact strings but start local revisions at one. */
export function validateBaseline(binding: Binding, input: unknown) {
  const { workspaceId, generation, cursor, documents } = v.parse(
    v.strictObject({
      ...scope,
      cursor: counter,
      documents: v.array(
        v.strictObject({
          key: v.pipe(
            v.string(),
            v.regex(/^(?:index|timer|(?:class|cabinet|locker|losik|sklady|gramy):[\s\S]{1,128})$/),
          ),
          version: v.literal(1),
          revision: counter,
          contents: v.string(),
        }),
      ),
    }),
    input,
  );
  checkBinding(binding, { workspaceId, generation });
  const keys = new Set<string>();
  const encoder = new TextEncoder();
  let total = 0;
  for (const { key, contents } of documents) {
    const size = encoder.encode(contents).length;
    total += size;
    if (keys.has(key) || size > 5 * 1024 * 1024 || total > 100 * 1024 * 1024)
      throw new Error("Invalid baseline documents");
    keys.add(key);
  }
  const data = assembleDocuments(documents, cursor);
  const encoded = splitDocuments(data);
  for (const { key, contents } of documents) {
    const root = parseSavedJson(contents);
    if (!record(root) || Object.hasOwn(root, "theme") || Object.hasOwn(root, "preferences"))
      throw new Error("Invalid teaching document");
    const saved = encoded.get(key);
    if (!saved || !sameJson(root, parseSavedJson(saved)))
      throw new Error("Lossy teaching document");
  }
  return {
    base: { workspaceId, generation, cursor, documentCount: documents.length },
    documents,
    data,
  };
}
