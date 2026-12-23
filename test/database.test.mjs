import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { openMobileSheetsDatabase } from "../index.mjs";

let directory;
let databasePath;

beforeEach(() => {
    directory = mkdtempSync(path.join(os.tmpdir(), "mobilesheets-test-"));
    databasePath = path.join(directory, "mobilesheets.db");

    const database = new DatabaseSync(databasePath);
    database.exec(`
        CREATE TABLE Songs (Id INTEGER PRIMARY KEY, Title TEXT, LastModified INTEGER);
        CREATE TABLE Files (
            Id INTEGER PRIMARY KEY,
            SongId INTEGER,
            Path TEXT,
            PageOrder TEXT,
            FileSize INTEGER,
            LastModified INTEGER,
            FileHash INTEGER
        );
        CREATE TABLE Collections (Id INTEGER PRIMARY KEY, Name TEXT);
        CREATE TABLE CollectionSong (
            Id INTEGER PRIMARY KEY,
            CollectionId INTEGER,
            SongId INTEGER
        );
        INSERT INTO Songs VALUES (1, 'Example Song', 100);
        INSERT INTO Files VALUES (1, 1, '/scores/example.pdf', '1', 10, 100, 123);
        INSERT INTO Collections VALUES (1, 'Example Collection');
        INSERT INTO CollectionSong VALUES (1, 1, 1);
    `);
    database.close();
});

afterEach(() => {
    rmSync(directory, { recursive: true, force: true });
});

test("reads files and collection contents", () => {
    const database = openMobileSheetsDatabase(databasePath);
    try {
        assert.deepEqual(database.listFiles(), [{
            Id: 1,
            SongId: 1,
            Path: "/scores/example.pdf",
            PageOrder: "1",
            FileSize: 10,
            LastModified: 100,
            FileHash: 123,
        }]);
        assert.deepEqual(database.listCollections(), [{
            Id: 1,
            Name: "Example Collection",
        }]);
        assert.deepEqual(database.getCollectionSongs("Example Collection"), [{
            Id: 1,
            Title: "Example Song",
        }]);
        assert.deepEqual(database.getCollectionFiles("Example Collection"), [{
            Id: 1,
            SongId: 1,
            Path: "/scores/example.pdf",
        }]);
    } finally {
        database.close();
    }
});

test("opens read-only by default and rejects updates", () => {
    const database = openMobileSheetsDatabase(databasePath);
    try {
        assert.throws(
            () => database.updateFileMetadata(1, {
                path: "/scores/updated.pdf",
                lastModified: 200,
                fileSize: 20,
                fileHash: 456,
            }),
            /opened read-only/
        );
    } finally {
        database.close();
    }
});

test("does not create a database when the path does not exist", () => {
    const missingPath = path.join(directory, "missing.db");
    assert.throws(
        () => openMobileSheetsDatabase(missingPath, { readOnly: false }),
        /Could not access MobileSheets database/
    );
    assert.equal(existsSync(missingPath), false);
});

test("requires an explicit boolean read-only option", () => {
    assert.throws(
        () => openMobileSheetsDatabase(databasePath, { readOnly: "false" }),
        /readOnly must be a boolean/
    );
});

test("updates file metadata and its parent song timestamp", () => {
    const database = openMobileSheetsDatabase(databasePath, { readOnly: false });
    try {
        database.updateFileMetadata(1, {
            path: "/scores/updated.pdf",
            lastModified: 200,
            fileSize: 20,
            fileHash: 456,
        });
    } finally {
        database.close();
    }

    const verify = new DatabaseSync(databasePath, { readOnly: true });
    try {
        assert.deepEqual(
            {
                ...verify.prepare("SELECT Path, LastModified, FileSize, FileHash FROM Files WHERE Id = 1").get(),
            },
            {
                Path: "/scores/updated.pdf",
                LastModified: 200,
                FileSize: 20,
                FileHash: 456,
            }
        );
        assert.ok(verify.prepare("SELECT LastModified FROM Songs WHERE Id = 1").get().LastModified > 100);
    } finally {
        verify.close();
    }
});

test("validates update values and missing file IDs", () => {
    const database = openMobileSheetsDatabase(databasePath, { readOnly: false });
    try {
        assert.throws(
            () => database.updateFileMetadata(1, {
                path: "/scores/updated.pdf",
                lastModified: -1,
                fileSize: 20,
                fileHash: 456,
            }),
            /lastModified must not be negative/
        );
        assert.throws(
            () => database.updateFileMetadata(2, {
                path: "/scores/updated.pdf",
                lastModified: 200,
                fileSize: 20,
                fileHash: 456,
            }),
            /No MobileSheets file exists/
        );
    } finally {
        database.close();
    }
});
