import { PDFDocument } from "pdf-lib";
import { createBackupWithDatabase } from "./createBackup.mjs";
import { updateMobileSheetsBackup } from "./syncBackup.mjs";
import { createImport, createImports } from "./createImport.mjs";
import schema from "./schema.mjs";

export { compareMobileSheetsDocuments } from "./compareDocuments.mjs";

let sqlitePromise;

async function preparePdfs(files) {
    if (!Array.isArray(files) || files.length === 0) {
        throw new TypeError("files must be a non-empty array");
    }
    return Promise.all(files.map(async (file, index) => {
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
}

function getSqlite() {
    if (!sqlitePromise) {
        sqlitePromise = import("sql.js/dist/sql-wasm-inline.js")
            .then(({ default: initSqlJs }) => initSqlJs())
            .catch((error) => {
                sqlitePromise = undefined;
                throw error;
            });
    }
    return sqlitePromise;
}

export async function createMobileSheetsBackup(options) {
    const files = await preparePdfs(options?.files);
    const sqlite = await getSqlite();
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

export async function createMobileSheetsSyncBackup(options) {
    const files = await preparePdfs(options?.files);
    const sqlite = await getSqlite();
    return updateMobileSheetsBackup({ ...options, files }, sqlite);
}

export async function createMobileSheetsImport(options) {
    const files = await preparePdfs(options?.files);
    return createImport({ ...options, files });
}

export async function createMobileSheetsImports(options) {
    const files = await preparePdfs(options?.files);
    return createImports({ ...options, files });
}
