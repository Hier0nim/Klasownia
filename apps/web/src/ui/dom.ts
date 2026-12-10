/** Find markup the caller requires. @param selector CSS selector. @param root Container to search. */
export function requireElement<T extends HTMLElement = HTMLElement>(
  selector: string,
  root: ParentNode = document,
): T {
  const element = root.querySelector(selector);
  if (!(element instanceof HTMLElement)) throw new Error(`Missing HTML element: ${selector}`);
  return element as T;
}

/** Find required markup by ID. @param id HTML ID. */
export function requireId<T extends HTMLElement = HTMLElement>(id: string): T {
  return requireElement<T>("#" + CSS.escape(id));
}
