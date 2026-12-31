import assert from "node:assert/strict";
import { test } from "node:test";
import { PDFDocument, PDFName, rgb } from "pdf-lib";
import { compareMobileSheetsDocuments, createMobileSheetsImport } from "../browser.mjs";
import { compareMobileSheetsDocuments as compareNode } from "../index.mjs";

async function makePdf(pageCount = 1) {
    const document = await PDFDocument.create();
    for (let i = 0; i < pageCount; i++) {
        document.addPage([300, 400]).drawRectangle({ x: 50, y: 100, width: 100, height: 40, color: rgb(0, 0, 0) });
    }
    return document.save();
}

const options = { maxDimension: 400 };

test("identical and metadata-only PDF changes are not score differences", async () => {
    const reference = await makePdf();
    const document = await PDFDocument.load(reference);
    document.setTitle("Different metadata");
    for (const uploaded of [reference, Buffer.from(reference), await document.save()]) {
        const result = await compareNode({ reference, uploaded, ...options });
        assert.equal(result.changed, false);
        assert.equal(result.pages[0].visualDifference.changedPixels, 0);
        assert.deepEqual(result.pages[0].annotations, { added: [], removed: [] });
    }
});

test("PDF ink is separated from base content and annotation removal is detected", async () => {
    const reference = await makePdf();
    const document = await PDFDocument.load(reference);
    const annotation = document.context.register(document.context.obj({
        Type: "Annot", Subtype: "Ink", Rect: [40, 200, 180, 280],
        InkList: [[50, 210, 90, 260, 170, 230]], C: [1, 0, 0],
        CA: 1, BS: { Type: "Border", W: 8, S: "S" },
    }));
    document.getPage(0).node.set(PDFName.of("Annots"), document.context.obj([annotation]));
    const uploaded = await document.save();
    const result = await compareMobileSheetsDocuments({ reference, uploaded, includePreviews: true, ...options });
    const page = result.pages[0];
    assert.equal(page.contentChanged, false);
    assert.equal(page.annotations.added[0].subtype, "Ink");
    assert.ok(page.visualDifference.changedPixels > 100);
    assert.ok(page.visualDifference.bounds.width > 100);
    assert.ok(page.visualDifference.regions.length > 0);
    assert.match(page.previews.difference, /^data:image\/png;base64,/);
    const removed = await compareMobileSheetsDocuments({ reference: uploaded, uploaded: reference, ...options });
    assert.equal(removed.pages[0].annotations.removed.length, 1);
    const unchanged = await compareMobileSheetsDocuments({ reference: uploaded, uploaded, ...options });
    assert.equal(unchanged.changed, false);
});

test("hard-coded content, crop and rotation changes are detected without annotations", async () => {
    const reference = await makePdf();
    for (const change of [
        (page) => page.drawRectangle({ x: 200, y: 200, width: 50, height: 50, color: rgb(1, 0, 0) }),
        (page) => page.setCropBox(20, 30, 260, 330),
        (page) => page.setRotation({ type: "degrees", angle: 90 }),
    ]) {
        const document = await PDFDocument.load(reference);
        change(document.getPage(0));
        const result = await compareMobileSheetsDocuments({ reference, uploaded: await document.save(), ...options });
        assert.equal(result.changed, true);
        assert.equal(result.pages[0].annotations.added.length, 0);
        assert.ok(result.pages[0].visualDifference.changedPixels > 100);
    }
});

test("rasterized content changes are detected", async () => {
    const reference = await makePdf();
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const task = pdfjs.getDocument({ data: reference.slice() });
    try {
        const source = await task.promise;
        const page = await source.getPage(1);
        const entry = source.canvasFactory.create(300, 400);
        try {
            await page.render({ canvas: entry.canvas, canvasContext: entry.context, viewport: page.getViewport({ scale: 1 }) }).promise;
            entry.context.fillStyle = "red";
            entry.context.fillRect(200, 50, 40, 40);
            const document = await PDFDocument.create();
            const image = await document.embedPng(entry.canvas.toBuffer("image/png"));
            document.addPage([300, 400]).drawImage(image, { x: 0, y: 0, width: 300, height: 400 });
            const result = await compareMobileSheetsDocuments({ reference, uploaded: await document.save(), ...options });
            assert.equal(result.pages[0].contentChanged, true);
            assert.equal(result.pages[0].geometryChanged, false);
            assert.equal(result.pages[0].annotations.added.length, 0);
            assert.ok(result.pages[0].contentDifference.changedPixels >= 1500);
        } finally {
            source.canvasFactory.destroy(entry);
        }
    } finally {
        await task.destroy();
    }
});

test("added and removed PDF pages retain their one-based indexes", async () => {
    const one = await makePdf();
    const three = await makePdf(3);
    for (const [reference, uploaded, status] of [[one, three, "added"], [three, one, "removed"]]) {
        const result = await compareMobileSheetsDocuments({ reference, uploaded, ...options });
        assert.deepEqual(result.pages.map((page) => [page.page, page.status]), [[1, "unchanged"], [2, status], [3, status]]);
        assert.equal(result.changed, true);
    }
});

function number(value, float = false) {
    const buffer = Buffer.alloc(4);
    if (float) buffer.writeFloatBE(value);
    else buffer.writeUInt32BE(value);
    return buffer;
}

const marker = (value) => number((0xffff0000 | value) >>> 0);

async function nativeMsf(reference) {
    const result = await createMobileSheetsImport({ files: [{ name: "score.pdf", data: reference }] });
    const bytes = Buffer.from(result.data);
    const crop = bytes.indexOf(marker(0x0124)) + 4;
    [20, 30, 280, 370].forEach((value, index) => bytes.writeUInt32BE(value, crop + index * 4));
    const ink = Buffer.concat([
        marker(0x0126), number(0), Buffer.from([2, 30]), number(1, true), number(1, true), number(2),
        number(300, true), number(400, true), Buffer.from([2]), number(0xffffff00), number(8, true),
        number(1), number(9), number(0, true), number(6, true), number(8, true),
        ...[60, 80, 150, 140].map((value) => number(value, true)),
        Buffer.from("7f7fffff7f7fffff", "hex"), marker(0x0135),
    ]);
    const offset = bytes.indexOf(marker(0x0139));
    return Buffer.concat([bytes.subarray(0, offset), ink, bytes.subarray(offset)]);
}

test("native MSF ink and crop are detected independently of its unchanged embedded PDF", async () => {
    const reference = await makePdf();
    const result = await compareMobileSheetsDocuments({ reference, uploaded: await nativeMsf(reference), ...options });
    const page = result.pages[0];
    assert.equal(result.format, "msf");
    assert.equal(page.contentChanged, false);
    assert.equal(page.geometryChanged, true);
    assert.deepEqual(page.native.crop, { left: 20, top: 30, right: 280, bottom: 370 });
    assert.deepEqual(page.native.annotations[0].strokes[0].points, [[60, 80], [150, 140]]);
    assert.ok(page.visualDifference.changedPixels > 100);
    const aligned = await compareMobileSheetsDocuments({ reference, uploaded: await nativeMsf(reference), ignoreCrop: true, ...options });
    assert.equal(aligned.pages[0].crop.source, "msf");
    assert.equal(aligned.pages[0].geometryIgnored, true);
    assert.equal(aligned.pages[0].contentChanged, false);
    assert.ok(aligned.pages[0].visualDifference.changedPixels > 100);
    assert.equal(aligned.changed, true);
});

test("empty, truncated and unsupported MSFs fail explicitly; plain MSFs compare unchanged", async () => {
    const reference = await makePdf();
    const plain = (await createMobileSheetsImport({ files: [{ name: "score.pdf", data: reference }] })).data;
    assert.equal((await compareMobileSheetsDocuments({ reference, uploaded: plain, ...options })).changed, false);
    const fullCrop = Buffer.from(plain);
    const cropOffset = fullCrop.indexOf(marker(0x0124)) + 4;
    fullCrop.writeUInt32BE(300, cropOffset + 8);
    fullCrop.writeUInt32BE(400, cropOffset + 12);
    assert.equal((await compareMobileSheetsDocuments({ reference, uploaded: fullCrop, ...options })).changed, false);
    const empty = Buffer.concat([Buffer.from(plain.subarray(0, 32)), marker(0x5000)]);
    empty.writeUInt32BE(0, 28);
    const unsupported = await nativeMsf(reference);
    unsupported.writeUInt32BE(3, unsupported.indexOf(marker(0x0126)) + 18);
    for (const [uploaded, message] of [
        [empty, /contains no songs/],
        [plain.subarray(0, 100), /Truncated/],
        [unsupported, /Unsupported native MSF annotation/],
    ]) {
        await assert.rejects(compareMobileSheetsDocuments({ reference, uploaded, ...options }), message);
    }
    await assert.rejects(compareMobileSheetsDocuments({ reference, uploaded: new Uint8Array([1, 2, 3]) }), /Could not read/);
    await assert.rejects(compareMobileSheetsDocuments({ reference, uploaded: reference, pixelTolerance: 255 }), /pixelTolerance/);
});

test("explicit PDF crops can be ignored without ignoring retained content or annotations", async () => {
    const source = await PDFDocument.load(await makePdf());
    const ink = source.context.register(source.context.obj({
        Type: "Annot", Subtype: "Ink", Rect: [40, 200, 180, 280],
        InkList: [[50, 210, 90, 260, 170, 230]], C: [1, 0, 0], CA: 1,
        BS: { Type: "Border", W: 8, S: "S" },
    }));
    const outside = source.context.register(source.context.obj({
        Type: "Annot", Subtype: "Ink", Rect: [5, 380, 15, 395],
        InkList: [[6, 381, 14, 394]], C: [0, 0, 1], CA: 1,
        BS: { Type: "Border", W: 2, S: "S" },
    }));
    source.getPage(0).node.set(PDFName.of("Annots"), source.context.obj([ink, outside]));
    const reference = await source.save();
    const cropped = await PDFDocument.load(reference);
    cropped.getPage(0).setCropBox(20, 30, 260, 330);
    cropped.getPage(0).node.set(PDFName.of("Annots"),
        cropped.context.obj([cropped.getPage(0).node.Annots().get(0)]));
    const uploaded = await cropped.save();
    const raw = await compareMobileSheetsDocuments({ reference, uploaded, ...options });
    assert.equal(raw.changed, true);
    assert.equal(raw.pages[0].crop.source, "pdf-box");
    assert.deepEqual(raw.pages[0].crop.margins, { left: 20, top: 40, right: 20, bottom: 30 });
    const aligned = await compareMobileSheetsDocuments({ reference, uploaded, ignoreCrop: true, ...options });
    assert.equal(aligned.changed, false);
    assert.equal(aligned.pages[0].geometryChanged, true);
    assert.equal(aligned.pages[0].geometryIgnored, true);
    assert.equal(aligned.pages[0].visualDifference.changedPixels, 0);
    assert.ok(aligned.pages[0].rawVisualDifference.changedPixels > 100);
    cropped.getPage(0).drawRectangle({ x: 210, y: 180, width: 25, height: 25, color: rgb(1, 0, 0) });
    const edited = await compareMobileSheetsDocuments({ reference, uploaded: await cropped.save(), ignoreCrop: true, ...options });
    assert.equal(edited.changed, true);
    assert.ok(edited.pages[0].contentDifference.changedPixels >= 600);
    cropped.getPage(0).node.delete(PDFName.of("Annots"));
    const removed = await compareMobileSheetsDocuments({ reference, uploaded: await cropped.save(), ignoreCrop: true, ...options });
    assert.equal(removed.pages[0].annotations.removed.length, 1);
});

async function rasterCrop(reference, edit = false) {
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const task = pdfjs.getDocument({ data: reference.slice() });
    try {
        const document = await task.promise;
        const page = await document.getPage(1);
        const full = document.canvasFactory.create(300, 400);
        const cropped = document.canvasFactory.create(260, 340);
        try {
            await page.render({ canvas: full.canvas, canvasContext: full.context, viewport: page.getViewport({ scale: 1 }) }).promise;
            cropped.context.drawImage(full.canvas, -20, -30);
            if (edit) {
                cropped.context.fillStyle = "red";
                cropped.context.fillRect(180, 200, 20, 20);
            }
            const output = await PDFDocument.create();
            const image = await output.embedPng(cropped.canvas.toBuffer("image/png"));
            output.addPage([260, 340]).drawImage(image, { x: 0, y: 0, width: 260, height: 340 });
            return output.save();
        } finally {
            document.canvasFactory.destroy(full);
            document.canvasFactory.destroy(cropped);
        }
    } finally {
        await task.destroy();
    }
}

test("flattened crops are located by image matching and genuine edits remain visible", async () => {
    const document = await PDFDocument.create();
    const page = document.addPage([300, 400]);
    for (const [x, y, width, height] of [[40, 310, 30, 12], [180, 280, 45, 16], [90, 190, 25, 18],
        [50, 100, 60, 10], [210, 55, 20, 22]]) {
        page.drawRectangle({ x, y, width, height, color: rgb(0, 0, 0) });
    }
    const reference = await document.save();
    for (const edit of [false, true]) {
        const result = await compareMobileSheetsDocuments({ reference, uploaded: await rasterCrop(reference, edit), ignoreCrop: true, ...options });
        const compared = result.pages[0];
        assert.equal(compared.crop.source, "visual");
        assert.deepEqual(compared.crop.margins, { left: 20, top: 30, right: 20, bottom: 30 });
        assert.equal(compared.crop.ignored, true);
        assert.equal(result.changed, edit);
        assert.equal(compared.contentDifference.changedPixels, edit ? 400 : 0);
    }
});

test("blank or unrelated smaller pages are not silently treated as crops", async () => {
    const blank = await PDFDocument.create();
    blank.addPage([300, 400]);
    const smaller = await PDFDocument.create();
    smaller.addPage([260, 340]);
    const reference = await blank.save();
    for (const uploaded of [await smaller.save(), await rasterCrop(await makePdf())]) {
        const result = await compareMobileSheetsDocuments({ reference, uploaded, ignoreCrop: true, ...options });
        assert.equal(result.changed, true);
        assert.equal(result.pages[0].crop, null);
        assert.equal(result.pages[0].geometryIgnored, false);
        assert.ok(result.warnings.some((warning) => warning.includes("no reliable crop alignment")));
    }
    const rotated = await PDFDocument.load(await makePdf());
    rotated.getPage(0).setRotation({ type: "degrees", angle: 90 });
    const result = await compareMobileSheetsDocuments({ reference: await makePdf(), uploaded: await rotated.save(), ignoreCrop: true, ...options });
    assert.equal(result.changed, true);
    assert.equal(result.pages[0].crop, null);
    const repeated = await PDFDocument.create();
    const repeatedPage = repeated.addPage([300, 400]);
    for (let y = 0; y < 400; y += 20) {
        for (let x = 0; x < 300; x += 20) {
            repeatedPage.drawRectangle({ x, y, width: 5, height: 5, color: rgb(0, 0, 0) });
        }
    }
    const repeatedPdf = await repeated.save();
    const ambiguous = await compareMobileSheetsDocuments({
        reference: repeatedPdf, uploaded: await rasterCrop(repeatedPdf), ignoreCrop: true, ...options,
    });
    assert.equal(ambiguous.pages[0].crop, null);
    assert.equal(ambiguous.pages[0].geometryIgnored, false);
    assert.equal(ambiguous.changed, true);
});

test("rendering tolerance removes neutral stroke noise but preserves added and removed ink", async () => {
    const score = async ({ shift = 0, tone = 0, note = true, dot } = {}) => {
        const document = await PDFDocument.create();
        const page = document.addPage([300, 400]);
        page.drawRectangle({ x: 50 + shift, y: 100 + shift, width: 200, height: 1, color: rgb(tone, tone, tone) });
        if (note) page.drawRectangle({ x: 180 + shift, y: 130 + shift, width: 5, height: 8, color: rgb(tone, tone, tone) });
        if (dot) page.drawRectangle({ x: 260, y: 200, width: 1, height: 1, color: dot });
        return document.save();
    };
    const reference = await score();
    const rerendered = await score({ shift: 1, tone: 0.4 });
    const tolerant = await compareMobileSheetsDocuments({ reference, uploaded: rerendered, ...options });
    const strict = await compareMobileSheetsDocuments({ reference, uploaded: rerendered, renderingTolerance: 0, ...options });
    assert.equal(tolerant.changed, false);
    assert.equal(tolerant.pages[0].visualDifference.changedPixels, 0);
    assert.ok(strict.pages[0].visualDifference.changedPixels > 200);
    for (const dot of [rgb(1, 0, 0), rgb(0, 0, 0)]) {
        const result = await compareMobileSheetsDocuments({ reference, uploaded: await score({ dot }), ...options });
        assert.equal(result.changed, true);
        assert.equal(result.pages[0].visualDifference.changedPixels, 1);
        const removed = await compareMobileSheetsDocuments({ reference: await score({ dot }), uploaded: reference, ...options });
        assert.equal(removed.pages[0].visualDifference.changedPixels, 1);
    }
    const removedNote = await compareMobileSheetsDocuments({ reference, uploaded: await score({ note: false }), ...options });
    assert.equal(removedNote.changed, true);
    assert.equal(removedNote.pages[0].visualDifference.changedPixels, 40);
    await assert.rejects(compareMobileSheetsDocuments({ reference, uploaded: reference, renderingTolerance: 4 }), /renderingTolerance/);
});

test("differences-only previews contain the exact mask and no unchanged score content", async () => {
    const document = await PDFDocument.load(await makePdf());
    document.getPage(0).drawRectangle({
        x: 200, y: 50, width: 20, height: 20, color: rgb(230 / 255, 30 / 255, 90 / 255),
    });
    const reference = await document.save();
    const edited = await PDFDocument.load(reference);
    edited.getPage(0).drawRectangle({ x: 260, y: 200, width: 1, height: 1, color: rgb(1, 0, 0) });
    const { createCanvas, loadImage } = await import("@napi-rs/canvas");
    for (const [uploaded, expected] of [[reference, 0], [await edited.save(), 1]]) {
        const result = await compareMobileSheetsDocuments({ reference, uploaded, includePreviews: true, ...options });
        const compared = result.pages[0];
        const image = await loadImage(compared.previews.differencesOnly);
        assert.equal(image.width, compared.visualDifference.width);
        assert.equal(image.height, compared.visualDifference.height);
        const canvas = createCanvas(image.width, image.height);
        const context = canvas.getContext("2d");
        context.drawImage(image, 0, 0);
        const { data } = context.getImageData(0, 0, image.width, image.height);
        let redPixels = 0;
        for (let index = 0; index < data.length; index += 4) {
            const pixel = Array.from(data.subarray(index, index + 4));
            if (pixel[0] === 230) {
                assert.deepEqual(pixel, [230, 30, 90, 255]);
                redPixels++;
                assert.equal(index / 4 % image.width, 260);
                assert.equal(Math.floor(index / 4 / image.width), 199);
            } else {
                assert.deepEqual(pixel, [255, 255, 255, 255]);
            }
        }
        assert.equal(redPixels, expected);
        assert.equal(redPixels, compared.visualDifference.changedPixels);
    }
});
