import initSqlJs from "sql.js/dist/sql-wasm-inline.js";
import { PDFDocument } from "pdf-lib";
import { createBackupWithDatabase } from "./createBackup.mjs";
import schema from "./schema.mjs";

let sqlitePromise;

export async function createMobileSheetsBackup(options) {
    if (!options || !Array.isArray(options.files) || options.files.length === 0) {
        throw new TypeError("files must be a non-empty array");
    }
    const files = await Promise.all(options.files.map(async (file, index) => {
        if (!file || !(file.data instanceof Uint8Array)) {
            throw new TypeError(`files[${index}].data must be a Uint8Array`);
        }
        let document;
        try {
            document = await PDFDocument.load(file.data, { updateMetadata: false });
        } catch (error) {
            throw new Error(`Could not read PDF ${file.name ?? index}: ${error.message}`, { cause: error });
        }
        return { ...file, pageCount: document.getPageCount() };
    }));
    if (!sqlitePromise) {
        sqlitePromise = initSqlJs().catch((error) => {
            sqlitePromise = undefined;
            throw error;
        });
    }
    const sqlite = await sqlitePromise;
    return createBackupWithDatabase({ ...options, files }, () => {
        const database = new sqlite.Database();
        return {
            exec: (sql) => database.run(sql),
            prepare: (sql) => {
                const statement = database.prepare(sql);
                return {
                    run: (...values) => statement.run(values),
                    get: () => {
                        if (!statement.step()) {
                            throw new Error(`SQLite query returned no result: ${sql}`);
                        }
                        return statement.getAsObject();
                    },
                };
            },
            serialize: () => database.export(),
            close: () => database.close(),
        };
    }, schema);
}
