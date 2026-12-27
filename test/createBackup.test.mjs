import assert from "node:assert/strict";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { createMobileSheetsBackup } from "../index.mjs";
import {
    calculateMobileSheetsFileHash,
    murmurHash3X86_32,
} from "../createBackup.mjs";

const fileMarker = Buffer.from("11deda2c5161659c", "hex");

function readSection(data, cursor) {
    const length = Number(data.readBigUInt64BE(cursor));
    const start = cursor + 8;
    return {
        data: data.subarray(start, start + length),
        next: start + length,
    };
}

function parseBackup(data) {
    assert.deepEqual(data.subarray(0, 4), Buffer.from("499602d7", "hex"));
    assert.equal(data.readUInt32BE(4), 1);
    const tagLength = data.readUInt16BE(8);
    let cursor = 10;
    assert.equal(data.toString("utf8", cursor, cursor + tagLength), "not_included");
    cursor += tagLength;

    const settings = readSection(data, cursor);
    const filters = readSection(data, settings.next);
    const optional = readSection(data, filters.next);
    assert.equal(optional.data.length, 0);
    const symbols = readSection(data, optional.next);
    assert.equal(data.readUInt32BE(symbols.next), 0);
    const database = readSection(data, symbols.next + 4);
    cursor = database.next;

    const files = [];
    while (!data.subarray(cursor, cursor + 8).equals(Buffer.alloc(8, 0xff))) {
        assert.deepEqual(data.subarray(cursor, cursor + 8), fileMarker);
        const id = Number(data.readBigUInt64BE(cursor + 8));
        const size = Number(data.readBigUInt64BE(cursor + 16));
        const start = cursor + 24;
        files.push({ id, data: data.subarray(start, start + size) });
        cursor = start + size;
    }
    assert.deepEqual(data.subarray(cursor), Buffer.alloc(8, 0xff));

    return {
        settings: settings.data.toString("utf8"),
        filters: filters.data.toString("utf8"),
        symbols: JSON.parse(symbols.data.toString("utf8")),
        database: database.data,
        files,
    };
}

test("creates a MobileSheets container with metadata and exact PDF bytes", () => {
    const pdf = Buffer.from("%PDF-1.7\nexample score\n%%EOF\n");
    const backup = createMobileSheetsBackup({
        libraryName: "Test & Library",
        date: new Date("2026-12-23T12:00:00Z"),
        files: [{
            name: "example.pdf",
            data: pdf,
            lastModified: 1_765_000_000_000,
            metadata: {
                title: "Example Score",
                artist: "Example Artist",
                keywords: "concert",
            },
        }],
        setlists: [{ name: "Concert", fileIndexes: [0, 0] }],
    });

    assert.equal(backup.fileName, "test_library_2026-12-23.msb");
    assert.equal(backup.mimeType, "application/octet-stream");

    const parsed = parseBackup(backup.data);
    assert.match(parsed.settings, /<string name="library_name">Test &amp; Library<\/string>/);
    assert.match(parsed.settings, /<string name="database_file">test_library\.db<\/string>/);
    assert.match(parsed.settings, /<string name="last_backup_name">test_library_2026-12-23\.msb<\/string>/);
    assert.equal(parsed.filters.includes("<UserFilters>"), true);
    assert.deepEqual(Object.keys(parsed.symbols), [
        "standard",
        "jazz",
        "jazzcord",
        "percussion",
        "user",
    ]);
    assert.equal(parsed.files.length, 1);
    assert.equal(parsed.files[0].id, 1);
    assert.deepEqual(parsed.files[0].data, pdf);

    const database = new DatabaseSync(":memory:");
    try {
        database.deserialize(parsed.database);
        assert.equal(database.prepare("PRAGMA user_version").get().user_version, 63);
        assert.equal(
            database.prepare("SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").get().count,
            59
        );
        assert.deepEqual(
            { ...database.prepare("SELECT Id, Title, Keywords FROM Songs").get() },
            { Id: 1, Title: "Example Score", Keywords: "concert" }
        );
        assert.deepEqual(
            { ...database.prepare("SELECT Id, SongId, Path, FileSize, LastModified, FileHash FROM Files").get() },
            {
                Id: 1,
                SongId: 1,
                Path: "example.pdf",
                FileSize: pdf.length,
                LastModified: 1_765_000_000_000,
                FileHash: calculateMobileSheetsFileHash(pdf),
            }
        );
        assert.equal(
            database.prepare("SELECT COUNT(*) AS count FROM ArtistsSongs").get().count,
            1
        );
        assert.deepEqual(
            database.prepare("SELECT SongId FROM SetlistSong ORDER BY Id").all().map((row) => row.SongId),
            [1, 1]
        );
    } finally {
        database.close();
    }
});

test("calculates standard MurmurHash3 x86 32-bit values", () => {
    assert.equal(murmurHash3X86_32(Buffer.alloc(0), 0), 0);
    assert.equal(murmurHash3X86_32(Buffer.from("foo"), 0), 0xf6a5c420);
    assert.equal(murmurHash3X86_32(Buffer.from("hello"), 0), 0x248bfa47);
});

test("does not duplicate the date when it is already in the backup name", () => {
    const backup = createMobileSheetsBackup({
        libraryName: "test",
        backupName: "test_2026-12-23.msb",
        date: new Date("2026-12-23T12:00:00Z"),
        files: [{ name: "score.pdf", data: Buffer.from("%PDF-1.7\n%%EOF\n") }],
    });
    assert.equal(backup.fileName, "test_2026-12-23.msb");
});

test("rejects duplicate names and non-PDF payloads", () => {
    const pdf = Buffer.from("%PDF-1.7\n%%EOF\n");
    const options = {
        libraryName: "Test",
        files: [
            { name: "same.pdf", data: pdf },
            { name: "SAME.PDF", data: pdf },
        ],
    };
    assert.throws(() => createMobileSheetsBackup(options), /Duplicate PDF filename/);
    assert.throws(
        () => createMobileSheetsBackup({
            libraryName: "Test",
            files: [{ name: "wrong.pdf", data: Buffer.from("not pdf") }],
        }),
        /is not a PDF/
    );
    assert.throws(
        () => createMobileSheetsBackup({
            libraryName: "Test",
            files: [{ name: "..\\outside.pdf", data: pdf }],
        }),
        /PDF filename without a directory/
    );
});
