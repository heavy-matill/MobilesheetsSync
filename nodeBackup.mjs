import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { createBackupWithDatabase } from "./createBackup.mjs";

let schema;

export function createMobileSheetsBackup(options) {
    schema ??= readFileSync(new URL("./mobilesheets-schema.sql", import.meta.url), "utf8");
    const backup = createBackupWithDatabase(options, () => new DatabaseSync(":memory:"), schema);
    return { ...backup, data: Buffer.from(backup.data) };
}
