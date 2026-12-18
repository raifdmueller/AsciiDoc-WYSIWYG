// #50: the OpenAPI contract of R2 as test data, with a validator for the JSON Schema subset it uses.
// Reads: src/docs/spec/r2/api/openapi.yaml
import { parse } from "@std/yaml";

// deno-lint-ignore no-explicit-any
export type Schema = Record<string, any>;

const SPEC_URL = new URL("../../src/docs/spec/r2/api/openapi.yaml", import.meta.url);

export async function loadSpec(): Promise<Schema> {
  return parse(await Deno.readTextFile(SPEC_URL)) as Schema;
}

/** Follows a local `$ref` such as `#/components/schemas/Error`. */
export function resolve(spec: Schema, node: Schema): Schema {
  let current = node;
  while (typeof current.$ref === "string") {
    const ref: string = current.$ref;
    if (!ref.startsWith("#/")) throw new Error(`unsupported $ref ${ref}`);
    current = ref.slice(2).split("/").reduce((n: Schema, part) => n?.[part], spec);
    if (current === undefined) throw new Error(`dangling $ref ${ref}`);
  }
  return current;
}

/** The JSON schema of an answer, or null if the contract defines none for this status. */
export function responseSchema(
  spec: Schema,
  path: string,
  method: string,
  status: number,
): Schema | null {
  const operation = spec.paths?.[path]?.[method];
  if (operation === undefined) throw new Error(`no operation ${method} ${path}`);
  const response = operation.responses?.[String(status)];
  if (response === undefined) return null;
  const schema = resolve(spec, response).content?.["application/json"]?.schema;
  return schema === undefined ? null : schema;
}

/** The properties a schema allows, `allOf` parts included, with the required ones. */
export function propertiesOf(spec: Schema, node: Schema): { all: string[]; required: string[] } {
  const schema = resolve(spec, node);
  const all = new Set<string>(Object.keys(schema.properties ?? {}));
  const required = new Set<string>(schema.required ?? []);
  for (const part of schema.allOf ?? []) {
    const inner = propertiesOf(spec, part);
    inner.all.forEach((p) => all.add(p));
    inner.required.forEach((p) => required.add(p));
  }
  return { all: [...all].sort(), required: [...required].sort() };
}

/** Violations of `value` against `node`; empty when it conforms. */
export function validate(
  spec: Schema,
  node: Schema,
  value: unknown,
  at = "$",
  /** The names the whole schema allows, when `node` is one part of an `allOf`. */
  allowed: string[] = propertiesOf(spec, node).all,
): string[] {
  const schema = resolve(spec, node);
  const errors: string[] = [];
  for (const part of schema.allOf ?? []) errors.push(...validate(spec, part, value, at, allowed));
  if (schema.enum !== undefined && !schema.enum.includes(value)) {
    errors.push(`${at}: ${JSON.stringify(value)} is not one of ${schema.enum.join(", ")}`);
  }
  // OpenAPI 3.1: `type: [string, "null"]` allows null or one other type.
  if (Array.isArray(schema.type)) {
    if (value === null && schema.type.includes("null")) return errors;
    const others = schema.type.filter((t: string) => t !== "null");
    if (others.length !== 1) throw new Error(`unsupported type ${schema.type}`);
    // The enum was checked above.
    const single: Schema = { ...schema, type: others[0], enum: undefined };
    return [...errors, ...validate(spec, single, value, at, allowed)];
  }
  switch (schema.type) {
    case undefined:
      break;
    case "string":
      if (typeof value !== "string") return [...errors, `${at}: not a string`];
      if (schema.maxLength !== undefined && value.length > schema.maxLength) {
        errors.push(`${at}: longer than ${schema.maxLength}`);
      }
      if (schema.pattern !== undefined && !new RegExp(schema.pattern, "u").test(value)) {
        errors.push(`${at}: does not match ${schema.pattern}`);
      }
      break;
    case "boolean":
      if (typeof value !== "boolean") errors.push(`${at}: not a boolean`);
      break;
    case "integer":
      if (!Number.isInteger(value)) errors.push(`${at}: not an integer`);
      break;
    case "array":
      if (!Array.isArray(value)) return [...errors, `${at}: not an array`];
      if (schema.maxItems !== undefined && value.length > schema.maxItems) {
        errors.push(`${at}: more than ${schema.maxItems} items`);
      }
      value.forEach((item, i) => errors.push(...validate(spec, schema.items, item, `${at}[${i}]`)));
      break;
    case "object": {
      if (typeof value !== "object" || value === null || Array.isArray(value)) {
        return [...errors, `${at}: not an object`];
      }
      const record = value as Record<string, unknown>;
      for (const name of schema.required ?? []) {
        if (!(name in record)) errors.push(`${at}: missing ${name}`);
      }
      const properties: Schema = schema.properties ?? {};
      for (const [name, item] of Object.entries(record)) {
        if (name in properties) {
          errors.push(...validate(spec, properties[name], item, `${at}.${name}`));
        } // The contract is closed: a property that no part of the schema names is a violation, also
        // where the YAML does not say `additionalProperties: false`, so an answer cannot drift.
        else if (!allowed.includes(name)) errors.push(`${at}: unexpected ${name}`);
      }
      break;
    }
    default:
      throw new Error(`unsupported type ${schema.type}`);
  }
  return errors;
}
