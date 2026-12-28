import { makeBackupFileName, prepareFiles, prepareSetlists } from "./createBackup.mjs";

const encoder = new TextEncoder();
const header = Uint8Array.of(
    0xff, 0x0f, 0x98, 0x34, 0xff, 0xff, 0x00, 0x01,
    0x00, 0x00, 0x00, 0x1d, 0x01, 0x01, 0x01, 0x01,
    0xff, 0xff, 0x00, 0x99, 0xff, 0xff, 0x01, 0x00
);

function number(value, length) {
    const bytes = new Uint8Array(length);
    const view = new DataView(bytes.buffer);
    if (length === 2) view.setUint16(0, value);
    else if (length === 4) view.setUint32(0, value);
    else view.setBigUint64(0, BigInt(value));
    return bytes;
}

function marker(value) {
    return Uint8Array.of(0xff, 0xff, value >> 8, value & 0xff);
}

function string(value) {
    if (value.includes("\0") || /[\uD800-\uDFFF\u{10000}-\u{10ffff}]/u.test(value)) {
        throw new TypeError("MobileSheets import strings cannot contain NUL or supplementary characters");
    }
    const bytes = encoder.encode(value);
    if (bytes.length > 65535) throw new RangeError("MobileSheets import string is too long");
    return [number(bytes.length, 2), bytes];
}

function concat(chunks) {
    const result = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
    let offset = 0;
    for (const chunk of chunks) {
        result.set(chunk, offset);
        offset += chunk.length;
    }
    return result;
}

function strings(values) {
    return [number(values.length, 4), ...values.flatMap(string)];
}

function song(file, included) {
    const chunks = [
        marker(0x0120), ...string(file.title), number(0, 4), ...string(file.sortTitle),
        ...strings(file.albums), ...strings(file.artists), ...strings(file.genres),
        ...strings(file.sourceTypes), ...string(file.keywords), ...string(file.custom),
        ...string(file.custom2), ...strings(file.customGroups), ...strings(file.composers),
        number(file.difficulty, 4), ...strings(file.keys), ...strings(file.signatures),
        ...strings(file.years), number(file.duration, 4), number(file.rating, 4),
        number(file.tempos.length, 4), ...file.tempos.map((tempo) => number(tempo, 4)),
        ...strings(file.collections),
        number(file.selectedPageCount, 4), number(0, 4),
        Uint8Array.of(0x3f, 0x80, 0, 0, 0), number(file.id, 4),
        new Uint8Array(34), number(file.selectedPageCount, 4),
    ];

    for (let page = 0; page < file.selectedPageCount; page += 1) {
        chunks.push(
            marker(0x0121), number(page, 4), number(page, 4),
            Uint8Array.of(0x42, 0xc8, 0, 0), new Uint8Array(8),
            Uint8Array.of(0x42, 0xc8, 0, 0), new Uint8Array(24),
            marker(0x0124), new Uint8Array(16), marker(0x0125),
            marker(0x0180), ...string("Layer 1"), number(page, 4),
            Uint8Array.of(1), number(0, 4), marker(0x0189), marker(0x0139)
        );
    }
    if (file.audioFiles.length) {
        chunks.push(marker(0x0140), number(file.audioFiles.length, 4));
        for (const audio of file.audioFiles) {
            chunks.push(
                ...string(audio.name), number(0, 4), number(audio.durationMs, 4),
                new Uint8Array(8).fill(0xff), Uint8Array.of(0), number(audio.durationMs, 4),
                Uint8Array.of(0x3f, 0x40, 0, 0), ...string(""), number(audio.fileHash >>> 0, 4),
                ...string(audio.name), number(0, 4), Uint8Array.of(0x3f, 0x80, 0, 0),
                number(audio.data.length, 8), ...string(audio.name)
            );
            if (!included.has(audio.name)) chunks.push(audio.data);
            included.add(audio.name);
        }
        chunks.push(marker(0x0144));
    }
    chunks.push(
        marker(0x0154), number(2, 4), new Uint8Array(18), Uint8Array.of(1, 0),
        marker(0x0157), marker(0x0170),
        number(0, 4), number(8000, 4), number(3, 4), number(1000, 4),
        number(20, 4), Uint8Array.of(0), number(2000, 4), marker(0x0179),
        marker(0x0501), number(1, 4), number(1, 4), ...string(file.pageOrder),
        ...string(file.name), number(0, 4), number(file.pageCount, 2),
        number(file.fileHash >>> 0, 4), new Uint8Array(8).fill(0xff),
        number(file.data.length, 8), ...string(file.name)
    );
    if (!included.has(file.name)) chunks.push(file.data);
    included.add(file.name);
    chunks.push(marker(0x0529), marker(0x0999));
    return chunks;
}

function serializeImport(files, setlists) {
    const chunks = [header];
    const included = new Set();
    if (setlists.length === 0) {
        chunks.push(number(1, 4), number(files.length, 4));
        for (const file of files) chunks.push(...song(file, included));
    } else {
        chunks.push(number(2, 4), number(setlists.length, 4));
        for (const setlist of setlists) {
            chunks.push(
                marker(0x0101), ...string(setlist.name), number(setlist.fileIndexes.length, 4),
                new Uint8Array(12), marker(0x0102), new Uint8Array(setlist.fileIndexes.length),
                marker(0x0103)
            );
            for (const index of setlist.fileIndexes) {
                chunks.push(...song(files[index], included));
            }
            chunks.push(marker(0x0119));
        }
    }
    chunks.push(marker(0x5000));
    return concat(chunks);
}

function prepareImports({ files, setlists = [], date = new Date(), importName = "mobilesheets_import" } = {}, split = false) {
    const fileName = makeBackupFileName(importName, date).replace(/\.msb$/, ".msf");
    if (!Array.isArray(files) || files.length === 0) throw new TypeError("files must be a non-empty array");
    const preparedFiles = prepareFiles(files, date.getTime());
    const preparedSetlists = prepareSetlists(setlists, preparedFiles.length);
    for (const file of preparedFiles) {
        if (file.pageCount > 65535) throw new RangeError("PDF page count exceeds the MSF limit");
    }

    const used = new Set(preparedSetlists.flatMap((setlist) => setlist.fileIndexes));
    if (preparedSetlists.length && used.size !== preparedFiles.length && !split) {
        throw new Error("Every file must be included in a setlist when creating a setlist import; use createMobileSheetsImports for mixed songs");
    }
    if (preparedSetlists.some((setlist) => setlist.fileIndexes.length === 0)) {
        throw new Error("Empty setlists are not supported in MSF imports");
    }
    const names = new Set();
    for (const setlist of preparedSetlists) {
        const key = setlist.name.normalize("NFC").toLocaleLowerCase("en-US");
        if (names.has(key)) throw new Error(`Duplicate setlist name: ${setlist.name}`);
        names.add(key);
    }

    const result = (name, data) => ({ fileName: name, mimeType: "application/octet-stream", data });
    const unlisted = preparedFiles.filter((_, index) => !used.has(index));
    if (preparedSetlists.length && unlisted.length) {
        return [
            result(fileName.replace(/\.msf$/, "-setlists.msf"), serializeImport(preparedFiles, preparedSetlists)),
            result(fileName.replace(/\.msf$/, "-songs.msf"), serializeImport(unlisted, [])),
        ];
    }
    return [result(fileName, serializeImport(preparedFiles, preparedSetlists))];
}

export function createImport(options) {
    return prepareImports(options)[0];
}

export function createImports(options) {
    return prepareImports(options, true);
}
