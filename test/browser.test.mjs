import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { PDFDocument } from "pdf-lib";
import { build } from "vite";
import { createMobileSheetsBackup, createMobileSheetsImport, createMobileSheetsImports, createMobileSheetsSyncBackup } from "../browser.mjs";
import { createMobileSheetsImports as createNodeImports } from "../index.mjs";
import { calculateMobileSheetsFileHash } from "../createBackup.mjs";
import schema from "../schema.mjs";

async function makePdf(pageCount) {
    const pdf = await PDFDocument.create();
    for (let i = 0; i < pageCount; i += 1) pdf.addPage();
    return pdf.save();
}

function extractDatabase(bytes) {
    const buffer = Buffer.from(bytes);
    let cursor = 10 + buffer.readUInt16BE(8);
    for (let i = 0; i < 4; i += 1) {
        cursor += 8 + Number(buffer.readBigUInt64BE(cursor));
    }
    cursor += 4;
    return buffer.subarray(cursor + 8, cursor + 8 + Number(buffer.readBigUInt64BE(cursor)));
}

function extractRecords(bytes, audioCounts = new Map()) {
    const buffer = Buffer.from(bytes);
    let cursor = 10 + buffer.readUInt16BE(8);
    for (let i = 0; i < 4; i += 1) cursor += 8 + Number(buffer.readBigUInt64BE(cursor));
    cursor += 4;
    cursor += 8 + Number(buffer.readBigUInt64BE(cursor));
    const records = new Map();
    while (!buffer.subarray(cursor, cursor + 8).equals(Buffer.alloc(8, 0xff))) {
        assert.equal(buffer.subarray(cursor, cursor + 8).toString("hex"), "11deda2c5161659c");
        const id = Number(buffer.readBigUInt64BE(cursor + 8));
        const size = Number(buffer.readBigUInt64BE(cursor + 16));
        cursor += 24;
        records.set(id, buffer.subarray(cursor, cursor + size));
        cursor += size;
        for (let i = 0; i < (audioCounts.get(id) ?? 0); i += 1) {
            const audioSize = Number(buffer.readBigUInt64BE(cursor));
            cursor += 8 + audioSize;
        }
    }
    assert.equal(cursor + 8, buffer.length);
    return records;
}

function readSongMetadata(buffer, offset) {
    let cursor = offset + 4;
    const number = () => {
        const value = buffer.readUInt32BE(cursor);
        cursor += 4;
        return value;
    };
    const string = () => {
        const length = buffer.readUInt16BE(cursor);
        cursor += 2;
        const value = buffer.toString("utf8", cursor, cursor + length);
        cursor += length;
        return value;
    };
    const strings = () => Array.from({ length: number() }, string);
    const title = string();
    assert.equal(number(), 0);
    const sortTitle = string();
    const albums = strings();
    const artists = strings();
    const genres = strings();
    const sourceTypes = strings();
    const keywords = string();
    const custom = string();
    const custom2 = string();
    const customGroups = strings();
    const composers = strings();
    const difficulty = number();
    const keys = strings();
    const signatures = strings();
    const years = strings();
    const duration = number();
    const rating = number();
    const tempos = Array.from({ length: number() }, number);
    const collections = strings();
    const pageCount = number();
    return { title, sortTitle, albums, artists, genres, sourceTypes, keywords, custom, custom2,
        customGroups, composers, difficulty, keys, signatures, years, duration, rating, tempos, collections, pageCount };
}

test("browser builds exclude SQLite from MSF imports and load it lazily for backups", async () => {
    const browserEntry = fileURLToPath(new URL("../browser.mjs", import.meta.url));
    for (const includeBackup of [false, true]) {
        const source = includeBackup
            ? "import { createMobileSheetsImport, createMobileSheetsBackup } from 'package-entry'; globalThis.api = [createMobileSheetsImport, createMobileSheetsBackup];"
            : "import { createMobileSheetsImport } from 'package-entry'; globalThis.api = createMobileSheetsImport;";
        const result = await build({
            configFile: false,
            logLevel: "silent",
            plugins: [{
                name: "bundle-test",
                resolveId(id) {
                    if (id === "test-entry") return "\0test-entry";
                    if (id === "package-entry") return browserEntry;
                },
                load(id) {
                    if (id === "\0test-entry") return source;
                },
            }],
            build: { write: false, minify: "esbuild", rollupOptions: { input: "test-entry" } },
        });
        const outputs = (Array.isArray(result) ? result.flatMap((item) => item.output) : result.output)
            .filter((item) => item.type === "chunk");
        const entry = outputs.find((item) => item.isEntry);
        const sqlite = outputs.find((item) => item.moduleIds.some((id) => id.includes("sql-wasm-inline")));
        assert.ok(entry);
        assert.ok(gzipSync(entry.code).length < 220 * 1024, "initial browser bundle exceeds 220 KiB gzipped");
        if (includeBackup) {
            assert.ok(sqlite && sqlite !== entry);
            assert.ok(entry.dynamicImports.includes(sqlite.fileName));
        } else {
            assert.equal(sqlite, undefined);
        }
    }
});

test("metadata, selected pages and shared audio are encoded in backups and imports", async () => {
    const pdf = await makePdf(5);
    const audio = { name: "track.wav", data: Buffer.from("RIFF synthetic audio WAVE"), durationMs: 1250 };
    const metadata = {
        title: "First", sortTitle: "Sort", artists: ["Artist A", "Artist B"], albums: ["Album"],
        genres: ["Genre"], sourceTypes: ["Source"], keywords: "Keywords", custom: "Custom",
        custom2: "Custom2", customGroups: ["Group"], composers: ["Composer"], difficulty: 8,
        keys: ["C"], signatures: ["4/4"], years: ["2022"], duration: 3723, rating: 4,
        tempos: [123, 147], collections: ["Collection"],
    };
    const files = [
        { name: "shared.pdf", data: pdf, pages: "2-3,5", audioFiles: [audio], metadata },
        { name: "shared.pdf", data: pdf, pages: "1", audioFiles: [audio],
            metadata: { title: "Second", artists: ["Artist A"], genres: ["Genre"] } },
    ];
    const backup = await createMobileSheetsBackup({ libraryName: "test", files });
    const db = new DatabaseSync(":memory:");
    try {
        db.deserialize(extractDatabase(backup.data));
        assert.deepEqual({ ...db.prepare("SELECT Title, SortTitle, Difficulty, Duration, Stars, Keywords, Custom, Custom2 FROM Songs WHERE Id = 1").get() },
            { Title: "First", SortTitle: "Sort", Difficulty: 7, Duration: 3723, Stars: 4,
                Keywords: "Keywords", Custom: "Custom", Custom2: "Custom2" });
        for (const [table, column, expected] of [
            ["Artists", "Name", ["Artist A", "Artist B"]], ["Books", "Title", ["Album"]],
            ["Genres", "Type", ["Genre"]], ["SourceType", "Type", ["Source"]],
            ["CustomGroup", "Name", ["Group"]], ["Composer", "Name", ["Composer"]],
            ["Key", "Name", ["C"]], ["Signature", "Name", ["4/4"]],
            ["Years", "Name", ["2022"]], ["Collections", "Name", ["Collection"]],
        ]) {
            assert.deepEqual(db.prepare(`SELECT "${column}" AS value FROM "${table}" ORDER BY Id`).all().map((row) => row.value), expected);
        }
        for (const table of ["BookSongs", "SourceTypeSongs", "CustomGroupSongs", "ComposerSongs",
            "KeySongs", "SignatureSongs", "YearsSongs", "CollectionSong"]) {
            assert.equal(db.prepare(`SELECT COUNT(*) AS count FROM "${table}" WHERE SongId = 1`).get().count, 1);
        }
        assert.equal(db.prepare("SELECT COUNT(*) AS count FROM ArtistsSongs WHERE ArtistId = 1").get().count, 2);
        assert.equal(db.prepare("SELECT COUNT(*) AS count FROM GenresSongs WHERE GenreId = 1").get().count, 2);
        assert.deepEqual(db.prepare("SELECT Tempo, TempoIndex FROM Tempos ORDER BY TempoIndex").all().map((row) => ({ ...row })),
            [{ Tempo: 123, TempoIndex: 0 }, { Tempo: 147, TempoIndex: 1 }]);
        assert.deepEqual(db.prepare("SELECT PageOrder FROM Files ORDER BY Id").all().map((row) => row.PageOrder), ["2-3,5", "1"]);
        assert.deepEqual(db.prepare("SELECT Title, FullDuration, EndPos FROM AudioFiles ORDER BY Id").all().map((row) => ({ ...row })),
            [{ Title: "track.wav", FullDuration: 1250, EndPos: 1250 }, { Title: "track.wav", FullDuration: 1250, EndPos: 1250 }]);
    } finally {
        db.close();
    }
    const backupBytes = Buffer.from(backup.data);
    assert.notEqual(backupBytes.indexOf(audio.data), -1);
    assert.equal(backupBytes.indexOf(audio.data, backupBytes.indexOf(audio.data) + 1), -1);
    const records = extractRecords(backup.data, new Map([[1, 1], [2, 1]]));
    assert.deepEqual(records.get(1), Buffer.from(pdf));
    assert.equal(records.get(2).length, 0);

    const imports = await createMobileSheetsImports({ files, setlists: [{ name: "Concert", fileIndexes: [0] }] });
    assert.equal(imports.length, 2);
    const setlistBytes = Buffer.from(imports[0].data);
    const songOffset = setlistBytes.indexOf(Buffer.from([0xff, 0xff, 0x01, 0x20]));
    assert.deepEqual(readSongMetadata(setlistBytes, songOffset), { ...metadata, difficulty: 7, pageCount: 3 });
    assert.ok(setlistBytes.includes(Buffer.from("2-3,5")));
    assert.ok(setlistBytes.includes(audio.data));
    assert.ok(Buffer.from(imports[1].data).includes(audio.data));
});

test("setlist imports embed shared PDF and audio only once", async () => {
    const pdf = await makePdf(2);
    const audio = Buffer.from("RIFF repeated audio WAVE");
    const result = await createMobileSheetsImport({
        files: [
            { name: "shared.pdf", data: pdf, pages: "1",
                audioFiles: [{ name: "track.wav", data: audio, durationMs: 1000 }] },
            { name: "shared.pdf", data: pdf, pages: "2",
                audioFiles: [{ name: "track.wav", data: audio, durationMs: 1000 }] },
        ],
        setlists: [{ name: "One", fileIndexes: [0, 1] }, { name: "Two", fileIndexes: [0] }],
    });
    const bytes = Buffer.from(result.data);
    for (const payload of [Buffer.from(pdf), audio]) {
        const first = bytes.indexOf(payload);
        assert.notEqual(first, -1);
        assert.equal(bytes.indexOf(payload, first + 1), -1);
    }
});

test("metadata and media validation rejects ambiguous or invalid inputs", async () => {
    const pdf = await makePdf(2);
    const file = { name: "score.pdf", data: pdf };
    for (const invalid of [
        { metadata: { artist: "A", artists: ["B"] } },
        { metadata: { composers: ["A", "A"] } },
        { metadata: { rating: 6 } },
        { metadata: { tempos: [0] } },
        { metadata: { unknown: "value" } },
        { pages: "2-1" }, { pages: "1,3" }, { pages: "1,,2" },
        { audioFiles: [{ name: "track.wav", data: Uint8Array.of(1) }] },
    ]) {
        await assert.rejects(createMobileSheetsImport({ files: [{ ...file, ...invalid }] }));
    }
    await assert.rejects(createMobileSheetsImport({ files: [file, { ...file, data: await makePdf(3) }] }),
        /Duplicate PDF filename/);
});

test("sync preserves audio payloads when replacing a PDF", async () => {
    const original = await makePdf(2);
    const replacement = await makePdf(3);
    const audio = Buffer.from("RIFF synthetic audio WAVE");
    const backup = await createMobileSheetsBackup({
        libraryName: "test",
        files: [{ name: "score.pdf", data: original, audioFiles: [{ name: "track.wav", data: audio, durationMs: 1000 }] }],
    });
    const updated = await createMobileSheetsSyncBackup({
        sourceBackup: backup.data, files: [{ name: "score.pdf", data: replacement }],
    });
    assert.deepEqual(extractRecords(updated.data, new Map([[1, 1]])).get(1), Buffer.from(replacement));
    assert.ok(Buffer.from(updated.data).includes(audio));
    const db = new DatabaseSync(":memory:");
    try {
        db.deserialize(extractDatabase(updated.data));
        assert.equal(db.prepare("SELECT FullDuration FROM AudioFiles").get().FullDuration, 1000);
    } finally {
        db.close();
    }
});

test("browser backup includes PDF pages and metadata in a valid database", async () => {
    const pdf = await makePdf(3);
    const backup = await createMobileSheetsBackup({
        libraryName: "test",
        date: new Date("2026-12-23T12:00:00Z"),
        files: [{
            name: "score.pdf",
            data: pdf,
            metadata: { title: "Test", artist: "Artist", keywords: "concert" },
        }],
    });
    assert.equal(backup.fileName, "test_2026-12-23.msb");
    assert.ok(backup.data instanceof Uint8Array);
    assert.notEqual(Buffer.from(backup.data).indexOf(pdf), -1);
    const database = new DatabaseSync(":memory:");
    try {
        database.deserialize(extractDatabase(backup.data));
        assert.deepEqual(
            { ...database.prepare("SELECT Path, PageOrder, SourceFilePageCount FROM Files").get() },
            { Path: "score.pdf", PageOrder: "1-3", SourceFilePageCount: 3 }
        );
        assert.deepEqual(
            { ...database.prepare("SELECT Title, Keywords FROM Songs").get() },
            { Title: "Test", Keywords: "concert" }
        );
        assert.equal(database.prepare("SELECT Name FROM Artists").get().Name, "Artist");
    } finally {
        database.close();
    }
});

test("browser backup rejects unreadable PDFs", async () => {
    await assert.rejects(
        createMobileSheetsBackup({
            libraryName: "test",
            files: [{ name: "bad.pdf", data: new TextEncoder().encode("%PDF-invalid") }],
        }),
        /Could not read PDF/
    );
});

test("browser backup rejects duplicate filenames", async () => {
    const pdf = await makePdf(1);
    await assert.rejects(
        createMobileSheetsBackup({
            libraryName: "test",
            files: [
                { name: "score.pdf", data: pdf },
                { name: "SCORE.pdf", data: pdf },
            ],
        }),
        /Duplicate PDF filename/
    );
});

test("browser backup includes ordered setlists and rejects invalid file references", async () => {
    const pdf = await makePdf(1);
    const options = {
        libraryName: "test",
        files: [{ name: "first.pdf", data: pdf }, { name: "second.pdf", data: pdf }],
        setlists: [
            { name: "Concert", fileIndexes: [1, 0, 1] },
            { name: "Empty", fileIndexes: [] },
        ],
    };
    const backup = await createMobileSheetsBackup(options);
    const database = new DatabaseSync(":memory:");
    try {
        database.deserialize(extractDatabase(backup.data));
        assert.deepEqual(database.prepare("SELECT Name, SortBy, Ascending FROM Setlists ORDER BY Id").all()
            .map((row) => ({ ...row })), [
            { Name: "Concert", SortBy: 0, Ascending: 1 },
            { Name: "Empty", SortBy: 0, Ascending: 1 },
        ]);
        assert.deepEqual(database.prepare("SELECT SetlistId, SongId FROM SetlistSong ORDER BY Id").all()
            .map((row) => ({ ...row })), [
            { SetlistId: 1, SongId: 2 },
            { SetlistId: 1, SongId: 1 },
            { SetlistId: 1, SongId: 2 },
        ]);
    } finally {
        database.close();
    }
    for (const badIndex of [-1, 2, 0.5, "0"]) {
        await assert.rejects(createMobileSheetsBackup({
            ...options, setlists: [{ name: "Invalid", fileIndexes: [badIndex] }],
        }), /invalid file index/);
    }
});

test("browser schema matches the Node schema", () => {
    assert.equal(schema, readFileSync(new URL("../mobilesheets-schema.sql", import.meta.url), "utf8"));
});

test("MSF import contains ordered setlists, metadata, PDF pages and shared files", async () => {
    const first = await makePdf(1);
    const second = await makePdf(2);
    const result = await createMobileSheetsImport({
        date: new Date("2026-12-28T12:00:00Z"),
        files: [
            { name: "first.pdf", data: first, metadata: { title: "First", artist: "Artist", keywords: "concert" } },
            { name: "second.pdf", data: second, metadata: { title: "Second" } },
        ],
        setlists: [
            { name: "Concert", fileIndexes: [1, 0] },
            { name: "Encore", fileIndexes: [0] },
        ],
    });
    const bytes = Buffer.from(result.data);
    const marker = (id) => Buffer.from([255, 255, id >> 8, id & 255]);
    const positions = (value) => {
        const found = [];
        for (let position = bytes.indexOf(value); position !== -1; position = bytes.indexOf(value, position + value.length)) {
            found.push(position);
        }
        return found;
    };
    const textAt = (offset) => {
        const length = bytes.readUInt16BE(offset);
        return bytes.toString("utf8", offset + 2, offset + 2 + length);
    };
    assert.equal(result.fileName, "mobilesheets_import_2026-12-28.msf");
    const setlists = positions(marker(0x0101));
    const songs = positions(marker(0x0120));
    assert.deepEqual(setlists.map((offset) => textAt(offset + 4)), ["Concert", "Encore"]);
    assert.deepEqual(songs.map((offset) => textAt(offset + 4)), ["Second", "First", "First"]);
    const firstHeader = bytes.subarray(songs[1], bytes.indexOf(marker(0x0121), songs[1]));
    assert.ok(firstHeader.includes(Buffer.from("Artist")));
    assert.ok(firstHeader.includes(Buffer.from("concert")));
    assert.equal(positions(Buffer.from(first)).length, 1);
    assert.equal(positions(Buffer.from(second)).length, 1);
    assert.equal(positions(marker(0x0121)).length, 4);
});

test("MSF import rejects unlisted songs, empty setlists and unsupported text", async () => {
    const pdf = await makePdf(1);
    const files = [{ name: "first.pdf", data: pdf }, { name: "second.pdf", data: pdf }];
    await assert.rejects(createMobileSheetsImport({
        files, setlists: [{ name: "Concert", fileIndexes: [0] }],
    }), /Every file/);
    await assert.rejects(createMobileSheetsImport({
        files, setlists: [{ name: "Concert", fileIndexes: [0, 1] }, { name: "Empty", fileIndexes: [] }],
    }), /Empty setlists/);
    await assert.rejects(createMobileSheetsImport({
        files, setlists: [{ name: "Concert", fileIndexes: [0] }, { name: "concert", fileIndexes: [1] }],
    }), /Duplicate setlist name/);
    await assert.rejects(createMobileSheetsImport({
        files: [{ ...files[0], metadata: { title: "Score 🎵" } }],
    }), /supplementary characters/);
});

test("MSF import can contain songs without a setlist", async () => {
    const pdf = await makePdf(1);
    const result = await createMobileSheetsImport({
        files: [{ name: "score.pdf", data: pdf, metadata: { title: "Score" } }],
    });
    const bytes = Buffer.from(result.data);
    assert.equal(bytes.readUInt32BE(24), 1);
    assert.equal(bytes.readUInt32BE(28), 1);
    assert.ok(bytes.includes(Buffer.from(pdf)));
    assert.equal(bytes.indexOf(Buffer.from([0xff, 0xff, 0x01, 0x01])), -1);
});

test("MSF imports split unlisted songs from ordered setlists", async () => {
    const pdfs = await Promise.all([makePdf(1), makePdf(2), makePdf(3)]);
    const options = {
        importName: "mixed",
        date: new Date("2026-12-28T12:00:00Z"),
        files: [
            { name: "free.pdf", data: pdfs[0], metadata: { title: "Free", artist: "Free Artist", keywords: "free keyword" } },
            { name: "first.pdf", data: pdfs[1], metadata: { title: "First" } },
            { name: "second.pdf", data: pdfs[2], metadata: { title: "Second" } },
        ],
        setlists: [
            { name: "Concert", fileIndexes: [2, 1] },
            { name: "Encore", fileIndexes: [1] },
        ],
    };
    const results = await createMobileSheetsImports(options);
    assert.deepEqual(results.map(({ fileName }) => fileName), [
        "mixed_2026-12-28-setlists.msf", "mixed_2026-12-28-songs.msf",
    ]);
    const [setlists, standalone] = results.map(({ data }) => Buffer.from(data));
    assert.equal(setlists.readUInt32BE(24), 2);
    assert.equal(standalone.readUInt32BE(24), 1);
    assert.equal(standalone.readUInt32BE(28), 1);
    assert.ok(setlists.indexOf(Buffer.from("Second")) < setlists.indexOf(Buffer.from("First")));
    assert.ok(setlists.includes(Buffer.from("Concert")));
    assert.ok(setlists.includes(Buffer.from("Encore")));
    assert.ok(!setlists.includes(Buffer.from("Free Artist")));
    assert.ok(standalone.includes(Buffer.from("Free Artist")));
    assert.ok(standalone.includes(Buffer.from("free keyword")));
    assert.ok(standalone.includes(Buffer.from(pdfs[0])));
    assert.ok(!standalone.includes(Buffer.from(pdfs[1])));
    assert.ok(setlists.includes(Buffer.from(pdfs[1])));
    assert.ok(setlists.includes(Buffer.from(pdfs[2])));
    assert.deepEqual((await createNodeImports(options)).map(({ data }) => data), results.map(({ data }) => data));

    await assert.rejects(createMobileSheetsImports({
        ...options,
        files: [options.files[0], { ...options.files[1], name: "FREE.pdf" }],
        setlists: [{ name: "Concert", fileIndexes: [1] }],
    }), /Duplicate PDF filename/);
    await assert.rejects(createMobileSheetsImports({
        ...options, setlists: [{ name: "Concert", fileIndexes: [3] }],
    }), /invalid file index/);
    await assert.rejects(createMobileSheetsImports({
        ...options,
        files: [{ ...options.files[0], metadata: { title: "Free 🎵" } }, ...options.files.slice(1)],
    }), /supplementary characters/);
    await assert.rejects(createMobileSheetsImports({
        ...options, setlists: [{ name: "Empty", fileIndexes: [] }],
    }), /Empty setlists/);
});

test("MSF imports return one unchanged package when no split is needed", async () => {
    const pdf = await makePdf(1);
    const options = {
        date: new Date("2026-12-28T12:00:00Z"),
        files: [{ name: "score.pdf", data: pdf }],
    };
    for (const setlists of [[], [{ name: "Concert", fileIndexes: [0] }]]) {
        const input = { ...options, setlists };
        assert.deepEqual(await createMobileSheetsImports(input), [await createMobileSheetsImport(input)]);
    }
});

test("sync backup replaces matching PDFs and preserves other songs and metadata", async () => {
    const oldPdf = await makePdf(1);
    const untouchedPdf = await makePdf(3);
    const replacement = await makePdf(2);
    const original = await createMobileSheetsBackup({
        libraryName: "test",
        date: new Date("2026-01-01T00:00:00Z"),
        files: [
            { name: "score.pdf", data: oldPdf, metadata: { title: "Original", artist: "Artist" } },
            { name: "other.pdf", data: untouchedPdf, metadata: { title: "Other" } },
        ],
        setlists: [{ name: "Concert", fileIndexes: [1, 0, 1] }],
    });
    const originalBytes = Uint8Array.from(original.data);
    const updated = await createMobileSheetsSyncBackup({
        sourceBackup: original.data,
        files: [{ name: "SCORE.pdf", data: replacement }],
        date: new Date("2026-01-02T00:00:00Z"),
    });
    assert.deepEqual(original.data, originalBytes);
    const before = extractRecords(original.data);
    const after = extractRecords(updated.data);
    assert.deepEqual([...before.keys()], [...after.keys()]);
    assert.deepEqual(after.get(1), Buffer.from(replacement));
    assert.deepEqual(after.get(2), before.get(2));
    const database = new DatabaseSync(":memory:");
    try {
        database.deserialize(extractDatabase(updated.data));
        const row = database.prepare(`SELECT f.Id, f.SongId, f.Path, f.FileSize, f.FileHash,
            f.SourceFilePageCount, f.PageOrder, f.LastModified, s.Title, s.LastModified AS SongModified
            FROM Files f JOIN Songs s ON s.Id = f.SongId WHERE f.SongId = 1`).get();
        assert.equal(row.Id, 1);
        assert.equal(row.Path, "score.pdf");
        assert.equal(row.Title, "Original");
        assert.equal(row.FileSize, replacement.length);
        assert.equal(row.FileHash, calculateMobileSheetsFileHash(replacement));
        assert.equal(row.SourceFilePageCount, 2);
        assert.equal(row.PageOrder, "1-2");
        assert.equal(row.LastModified, row.SongModified);
        assert.ok(row.LastModified >= Date.parse("2026-01-02T00:00:00Z"));
        assert.equal(database.prepare("SELECT Title FROM Songs WHERE Id = 2").get().Title, "Other");
        assert.equal(database.prepare("SELECT Name FROM Artists").get().Name, "Artist");
        assert.deepEqual(database.prepare("SELECT SongId FROM SetlistSong ORDER BY Id").all().map((row) => row.SongId), [2, 1, 2]);
    } finally {
        database.close();
    }
});

test("sync backup rejects unmatched, duplicate, unchanged and malformed inputs", async () => {
    const oldPdf = await makePdf(1);
    const replacement = await makePdf(2);
    const original = await createMobileSheetsBackup({
        libraryName: "test",
        files: [{ name: "score.pdf", data: oldPdf }],
    });
    const options = { sourceBackup: original.data };
    await assert.rejects(createMobileSheetsSyncBackup({
        ...options, files: [{ name: "missing.pdf", data: replacement }],
    }), /exactly one matching PDF/);
    await assert.rejects(createMobileSheetsSyncBackup({
        ...options, files: [{ name: "score.pdf", data: replacement }, { name: "SCORE.pdf", data: replacement }],
    }), /Duplicate PDF filename/);
    await assert.rejects(createMobileSheetsSyncBackup({
        ...options, files: [{ name: "score.pdf", data: oldPdf }],
    }), /No replacement PDF differs/);
    await assert.rejects(createMobileSheetsSyncBackup({
        sourceBackup: original.data.subarray(0, 100), files: [{ name: "score.pdf", data: replacement }],
    }), /Invalid or truncated/);
});
