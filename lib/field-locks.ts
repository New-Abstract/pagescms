/**
 * Webstudio: what a client may change, enforced on the server.
 *
 * In .pages.yml the website builder locks fields for clients with `hidden: true`
 * (not shown) or `readonly: true` (shown, can't be changed), and marks blocks that
 * may appear only once with `once: true`. The editor respects that on screen; this
 * file makes the server respect it too, so a client can't get around it by sending
 * a hand-made request.
 *
 * How a locked field is treated when a client saves:
 * - Outside a list: it always keeps the value that is in the file now (a new entry,
 *   or a value that wasn't there yet, gets the field's start value).
 * - Inside a list (a block, a price line): the item keeps its value if that value
 *   was already somewhere in this list. That way moving, copying and removing items
 *   keeps working. Any other value becomes the field's start value.
 *
 * Only clients (no GitHub account) are held to this; the builder can edit anything.
 */
import { writeFns } from "@/fields/registry";
import { deepMap, initializeState } from "@/lib/schema";
import type { Field } from "@/types/field";

type Visit = {
  /** Where this field sits in the schema, the same for every item of a list. */
  pattern: string;
  /** True when the field sits (somewhere) inside a list item. */
  inList: boolean;
  field: Field;
  holder: Record<string, any>;
};

const isObject = (value: unknown): value is Record<string, any> =>
  value != null && typeof value === "object" && !Array.isArray(value) && !(value instanceof Date);

const isLocked = (field: Field) => Boolean(field?.hidden || field?.readonly);

/** Calls visit for every locked field, and onBlockList for every list of blocks. */
const walk = (
  data: unknown,
  fields: Field[] | undefined,
  pattern: string,
  inList: boolean,
  visit: (visit: Visit) => void,
  onBlockList?: (field: Field, pattern: string, items: any[]) => void,
) => {
  if (!isObject(data) || !Array.isArray(fields)) return;
  for (const field of fields) {
    if (!field?.name) continue;
    const here = `${pattern}.${field.name}`;
    if (isLocked(field)) {
      visit({ pattern: here, inList, field, holder: data });
      continue;
    }
    const value = data[field.name];
    if (field.type === "object") {
      if (field.list) {
        if (Array.isArray(value)) value.forEach((item) => walk(item, field.fields, `${here}[]`, true, visit, onBlockList));
      } else {
        walk(value, field.fields, here, inList, visit, onBlockList);
      }
    } else if (field.type === "block") {
      const blockKey = field.blockKey || "_block";
      const items = field.list ? (Array.isArray(value) ? value : []) : (value ? [value] : []);
      if (field.list && onBlockList) onBlockList(field, here, items);
      for (const item of items) {
        const blockName = item?.[blockKey];
        const block = field.blocks?.find((candidate) => candidate?.name === blockName);
        if (!block) continue;
        walk(item, block.fields, `${here}${field.list ? "[]" : ""}<${block.name}>`, inList || Boolean(field.list), visit, onBlockList);
      }
    }
  }
};

/** True when this schema has anything a client is held to. */
const hasClientLocks = (fields: Field[] | undefined): boolean => {
  if (!Array.isArray(fields)) return false;
  return fields.some((field) => {
    if (!field) return false;
    if (isLocked(field)) return true;
    if (field.type === "object") return hasClientLocks(field.fields);
    if (field.type === "block") {
      return (field.blocks ?? []).some((block) => (field.list && block?.once) || hasClientLocks(block?.fields));
    }
    return false;
  });
};

/** One text per value, the same for equal values whatever the key order. */
const canonical = (value: unknown): string => {
  const sort = (input: any): any => {
    if (input instanceof Date) return { $date: input.toISOString() };
    if (Array.isArray(input)) return input.map(sort);
    if (isObject(input)) {
      return Object.keys(input).sort().reduce((out: Record<string, any>, key) => {
        if (input[key] !== undefined) out[key] = sort(input[key]);
        return out;
      }, {});
    }
    return input;
  };
  const isEmpty = value == null || value === "" || (Array.isArray(value) && value.length === 0);
  return isEmpty ? "∅" : JSON.stringify(sort(value));
};

/** The start value of a field, as it is written to the file. */
const startValue = (field: Field, configObject: Record<string, any>) => {
  const state = initializeState([field], {});
  const written = deepMap(state, [field], (value, inner) => {
    const write = writeFns[inner.type as string];
    return write ? write(value, inner, configObject) : value;
  });
  return written[field.name];
};

class FieldLockError extends Error {
  status = 400;
  label: string;
  constructor(label: string) {
    super(`The block "${label}" may be used only once.`);
    this.label = label;
  }
}

/**
 * Puts the locked values back into `next` (changed in place) and checks blocks that
 * may appear once. `previous` is the entry as it is in the file now, or null for a
 * new entry. Both are in file form (as parsed from the file).
 */
const enforceClientLocks = (
  next: Record<string, any>,
  previous: Record<string, any> | null,
  fields: Field[],
  configObject: Record<string, any> = {},
): { restored: string[] } => {
  const single = new Map<string, any>();
  const inLists = new Map<string, Set<string>>();
  const onceBefore = new Map<string, number>();

  if (previous) {
    walk(previous, fields, "", false, ({ pattern, inList, field, holder }) => {
      const value = holder[field.name];
      if (inList) {
        if (!inLists.has(pattern)) inLists.set(pattern, new Set());
        inLists.get(pattern)!.add(canonical(value));
      } else {
        single.set(pattern, value);
      }
    }, (field, pattern, items) => {
      const blockKey = field.blockKey || "_block";
      for (const block of field.blocks ?? []) {
        if (!block?.once) continue;
        const count = items.filter((item) => item?.[blockKey] === block.name).length;
        const key = `${pattern}<${block.name}>`;
        onceBefore.set(key, Math.max(onceBefore.get(key) ?? 0, count));
      }
    });
  }

  const restored: string[] = [];
  const put = (holder: Record<string, any>, name: string, value: any) => {
    if (value === undefined) delete holder[name];
    else holder[name] = JSON.parse(JSON.stringify(value));
  };

  walk(next, fields, "", false, ({ pattern, inList, field, holder }) => {
    const value = holder[field.name];
    const key = canonical(value);
    if (inList) {
      if (inLists.get(pattern)?.has(key)) return;
      const start = startValue(field, configObject);
      // A new item: whatever the editor filled in as start value is fine as long
      // as it's empty, or equal to the start value the server works out.
      if (key === "∅" || key === canonical(start)) return;
      put(holder, field.name, start);
      restored.push(pattern);
      return;
    }
    const keep = previous && single.has(pattern)
      ? single.get(pattern)
      : startValue(field, configObject);
    if (key === canonical(keep)) return;
    // A value the file didn't have yet (a field added later): the editor's start value is fine.
    if (previous && single.has(pattern) && canonical(single.get(pattern)) === "∅") {
      const start = startValue(field, configObject);
      if (key === "∅" || key === canonical(start)) return;
    } else if (!previous || !single.has(pattern)) {
      if (key === "∅") return;
    }
    put(holder, field.name, keep);
    restored.push(pattern);
  }, (field, pattern, items) => {
    const blockKey = field.blockKey || "_block";
    for (const block of field.blocks ?? []) {
      if (!block?.once) continue;
      const count = items.filter((item) => item?.[blockKey] === block.name).length;
      const allowed = Math.max(1, onceBefore.get(`${pattern}<${block.name}>`) ?? 0);
      if (count > allowed) {
        throw new FieldLockError(typeof block.label === "string" ? block.label : block.name);
      }
    }
  });

  return { restored };
};

export { enforceClientLocks, hasClientLocks, canonical, FieldLockError };
