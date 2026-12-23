import { statSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

export { createMobileSheetsBackup } from "./createBackup.mjs";

const FILE_COLUMNS = "Id, SongId, Path, PageOrder, FileSize, LastModified, FileHash";

export class MobileSheetsDatabase {
    #database;
    #readOnly;
    #closed = false;

    constructor(databasePath, { readOnly = true } = {}) {
        if (typeof databasePath !== "string" || databasePath.trim() === "") {
            throw new TypeError("databasePath must be a non-empty path");
        }
        if (typeof readOnly !== "boolean") {
            throw new TypeError("readOnly must be a boolean");
        }
        let fileStats;
        try {
            fileStats = statSync(databasePath);
        } catch (error) {
            throw new Error(`Could not access MobileSheets database: ${databasePath}`, {
                cause: error,
            });
        }
        if (!fileStats.isFile()) {
            throw new TypeError("databasePath must point to a database file");
        }

        this.#readOnly = readOnly;
        this.#database = new DatabaseSync(databasePath, { readOnly });
    }

    listFiles() {
        this.#assertOpen();
        return this.#database.prepare(
            `SELECT ${FILE_COLUMNS} FROM Files ORDER BY Id`
        ).all().map((row) => ({ ...row }));
    }

    listCollections() {
        this.#assertOpen();
        return this.#database.prepare(
            "SELECT Id, Name FROM Collections ORDER BY Name"
        ).all().map((row) => ({ ...row }));
    }

    getCollectionSongs(collectionName) {
        this.#assertCollectionName(collectionName);
        this.#assertOpen();
        return this.#database.prepare(`
            SELECT DISTINCT s.Id, s.Title
            FROM Songs s
            JOIN CollectionSong cs ON s.Id = cs.SongId
            JOIN Collections c ON c.Id = cs.CollectionId
            WHERE c.Name = ?
            ORDER BY s.Title
        `).all(collectionName).map((row) => ({ ...row }));
    }

    getCollectionFiles(collectionName) {
        this.#assertCollectionName(collectionName);
        this.#assertOpen();
        return this.#database.prepare(`
            SELECT DISTINCT f.Id, f.SongId, f.Path
            FROM Files f
            JOIN CollectionSong cs ON f.SongId = cs.SongId
            JOIN Collections c ON c.Id = cs.CollectionId
            WHERE c.Name = ?
            ORDER BY f.Path
        `).all(collectionName).map((row) => ({ ...row }));
    }

    updateFileMetadata(fileId, { path, lastModified, fileSize, fileHash }) {
        this.#assertOpen();
        this.#assertWritable();
        this.#assertPositiveInteger(fileId, "fileId");
        this.#assertNonEmptyString(path, "path");
        this.#assertNonNegativeInteger(lastModified, "lastModified");
        this.#assertNonNegativeInteger(fileSize, "fileSize");
        this.#assertInteger(fileHash, "fileHash");

        this.#database.exec("BEGIN IMMEDIATE");
        try {
            const file = this.#database.prepare(
                "SELECT SongId FROM Files WHERE Id = ?"
            ).get(fileId);
            if (!file) {
                throw new Error(`No MobileSheets file exists with Id ${fileId}`);
            }

            this.#database.prepare(`
                UPDATE Files
                SET Path = ?, LastModified = ?, FileSize = ?, FileHash = ?
                WHERE Id = ?
            `).run(path, lastModified, fileSize, fileHash, fileId);

            this.#database.prepare(
                "UPDATE Songs SET LastModified = ? WHERE Id = ?"
            ).run(Date.now(), file.SongId);
            this.#database.exec("COMMIT");
        } catch (error) {
            try {
                this.#database.exec("ROLLBACK");
            } catch (rollbackError) {
                throw new AggregateError(
                    [error, rollbackError],
                    "File metadata update failed and its transaction could not be rolled back"
                );
            }
            throw error;
        }
    }

    close() {
        this.#assertOpen();
        this.#database.close();
        this.#closed = true;
    }

    #assertOpen() {
        if (this.#closed) {
            throw new Error("The MobileSheets database connection is closed");
        }
    }

    #assertWritable() {
        if (this.#readOnly) {
            throw new Error(
                "This database was opened read-only; pass { readOnly: false } to enable updates"
            );
        }
    }

    #assertCollectionName(value) {
        this.#assertNonEmptyString(value, "collectionName");
    }

    #assertNonEmptyString(value, name) {
        if (typeof value !== "string" || value.trim() === "") {
            throw new TypeError(`${name} must be a non-empty string`);
        }
    }

    #assertPositiveInteger(value, name) {
        this.#assertInteger(value, name);
        if (value <= 0) {
            throw new RangeError(`${name} must be greater than zero`);
        }
    }

    #assertNonNegativeInteger(value, name) {
        this.#assertInteger(value, name);
        if (value < 0) {
            throw new RangeError(`${name} must not be negative`);
        }
    }

    #assertInteger(value, name) {
        if (!Number.isSafeInteger(value)) {
            throw new TypeError(`${name} must be a safe integer`);
        }
    }
}

export function openMobileSheetsDatabase(databasePath, options) {
    return new MobileSheetsDatabase(databasePath, options);
}
