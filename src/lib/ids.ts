import { randomBytes } from "node:crypto";

/** Short, URL- and filename-safe id (lowercase alphanumeric, time-sortable prefix). */
export function createId() {
  return Date.now().toString(36) + randomBytes(10).toString("hex");
}
