import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { PDFDocument } from "pdf-lib";
import { createMobileSheetsBackup } from "../browser.mjs";
import schema from "../schema.mjs";

async function makePdf(pageCount) {
    const pdf = await PDFDocument.create();
    for (let i = 0; i < pageCount; i += 1) pdf.addPage();
    return pdf.save();
}

function extractDatabase(bytes) {
    const buffer = Buffer.from(bytes);
    let cursor = 10 + buffer.readUInt16BE(8);
    for (let i = 0; i < 3; i += 1) {
        cursor += 8 + Number(buffer.readBigUInt64BE(cursor));
    }
    return buffer.subarray(cursor + 8, cursor + 8 + Number(buffer.readBigUInt64BE(cursor)));
}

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

test("browser schema matches the Node schema", () => {
    assert.equal(schema, readFileSync(new URL("../mobilesheets-schema.sql", import.meta.url), "utf8"));
});
