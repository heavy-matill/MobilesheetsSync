import { calculateMobileSheetsFileHash, makeBackupFileName } from "./createBackup.mjs";

const magic = Uint8Array.of(0x49, 0x96, 0x02, 0xd7);
const marker = Uint8Array.of(0x11, 0xde, 0xda, 0x2c, 0x51, 0x61, 0x65, 0x9c);
const endMarker = new Uint8Array(8).fill(0xff);
const encoder = new TextEncoder();

function matches(bytes, offset, expected) {
    return expected.every((value, index) => bytes[offset + index] === value);
}

function uint64(value) {
    const bytes = new Uint8Array(8);
    new DataView(bytes.buffer).setBigUint64(0, BigInt(value));
    return bytes;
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

function parseBackup(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let cursor = 0;
    function take(length) {
        if (!Number.isSafeInteger(length) || length < 0 || length > bytes.length - cursor) {
            throw new Error("Invalid or truncated MobileSheets backup");
        }
        const start = cursor;
        cursor += length;
        return bytes.subarray(start, cursor);
    }
    function read64() {
        const start = cursor;
        take(8);
        const value = view.getBigUint64(start);
        if (value > BigInt(Number.MAX_SAFE_INTEGER)) {
            throw new Error("Unsupported length or ID in MobileSheets backup");
        }
        return Number(value);
    }
    function readSection() {
        return take(read64());
    }

    if (!matches(bytes, 0, magic)) throw new Error("Invalid MobileSheets backup signature");
    take(4);
    take(4);
    if (view.getUint32(4) !== 1) throw new Error("Unsupported MobileSheets backup version");
    const nameOffset = cursor;
    take(2);
    const name = take(view.getUint16(nameOffset));
    if (!matches(name, 0, encoder.encode("not_included")) || name.length !== 12) {
        throw new Error("Unsupported MobileSheets backup header");
    }
    for (let index = 0; index < 4; index += 1) readSection();
    const reservedOffset = cursor;
    take(4);
    if (view.getUint32(reservedOffset) !== 0) {
        throw new Error("Unsupported MobileSheets backup sections");
    }
    const databaseLengthOffset = cursor;
    const database = readSection();
    if (!matches(database, 0, encoder.encode("SQLite format 3\0"))) {
        throw new Error("MobileSheets backup does not contain a SQLite database");
    }
    const records = [];
    for (;;) {
        const start = cursor;
        take(8);
        if (matches(bytes, start, endMarker)) break;
        if (!matches(bytes, start, marker)) {
            throw new Error("Unsupported MobileSheets file record");
        }
        const songId = read64();
        const payloads = [];
        while (!matches(bytes, cursor, marker) && !matches(bytes, cursor, endMarker)) {
            payloads.push(take(read64()));
        }
        records.push({ songId, payload: payloads[0], additionalPayloads: payloads.slice(1),
            raw: bytes.subarray(start, cursor) });
    }
    if (cursor !== bytes.length) throw new Error("Unexpected data after MobileSheets backup");
    return { prefix: bytes.subarray(0, databaseLengthOffset), database, records };
}

function rows(database, sql) {
    const result = database.exec(sql);
    if (result.length === 0) return [];
    const { columns, values } = result[0];
    return values.map((value) => Object.fromEntries(columns.map((column, index) => [column, value[index]])));
}

function nameKey(name) {
    return name.replace(/\\/g, "/").split("/").pop().normalize("NFC").toLocaleLowerCase("en-US");
}

function nextTimestamp(dateValue, ...previousValues) {
    const values = previousValues.map((value) => {
        if (!Number.isSafeInteger(value) || value < 0 || value === Number.MAX_SAFE_INTEGER) {
            throw new Error("Invalid modification time in source backup");
        }
        return value + 1;
    });
    return Math.max(dateValue, ...values);
}

export function updateMobileSheetsBackup({ sourceBackup, files, date = new Date(), backupName = "mobilesheets_sync" }, sqlite) {
    if (!(sourceBackup instanceof Uint8Array)) {
        throw new TypeError("sourceBackup must be a Uint8Array");
    }
    if (!Array.isArray(files) || files.length === 0) {
        throw new TypeError("files must be a non-empty array");
    }
    const fileName = makeBackupFileName(backupName, date);
    const parsed = parseBackup(Uint8Array.from(sourceBackup));
    const database = new sqlite.Database(parsed.database);
    try {
        const fileRows = rows(database, `
            SELECT f.Id, f.SongId, f.Path, f.FileSize, f.LastModified,
                   f.PageOrder, f.SourceFilePageCount, s.LastModified AS SongModified
            FROM Files f LEFT JOIN Songs s ON s.Id = f.SongId
        `);
        const seen = new Set();
        const replacements = new Map();
        let changedCount = 0;

        for (const [index, file] of files.entries()) {
            if (!file || typeof file.name !== "string" || !file.name.trim()
                || /[\\/]/.test(file.name) || !/\.pdf$/i.test(file.name)) {
                throw new TypeError(`files[${index}].name must be a PDF filename without a directory`);
            }
            if (!(file.data instanceof Uint8Array) || file.data.length < 5
                || !matches(file.data, 0, encoder.encode("%PDF-"))) {
                throw new TypeError(`files[${index}].data is not a PDF`);
            }
            if (!Number.isSafeInteger(file.pageCount) || file.pageCount < 1) {
                throw new TypeError(`files[${index}].pageCount must be a positive safe integer`);
            }
            const key = nameKey(file.name);
            if (seen.has(key)) throw new Error(`Duplicate PDF filename: ${file.name}`);
            seen.add(key);
            const matching = fileRows.filter((row) => row.Path && nameKey(row.Path) === key);
            if (matching.length !== 1) {
                throw new Error(`Expected exactly one matching PDF in the source backup: ${file.name} (found ${matching.length})`);
            }
            const row = matching[0];
            if (fileRows.filter((other) => other.SongId === row.SongId && other.Path).length !== 1) {
                throw new Error(`Songs with multiple files are not supported: ${file.name}`);
            }
            const matchingRecords = parsed.records.filter((record) => record.songId === row.SongId);
            if (matchingRecords.length !== 1 || !matchingRecords[0].payload) {
                throw new Error(`Expected exactly one embedded PDF for ${file.name}`);
            }
            const original = matchingRecords[0].payload;
            if (row.FileSize !== original.length) {
                throw new Error(`PDF size does not match the source database: ${file.name}`);
            }
            if (original.length === file.data.length && original.every((value, i) => value === file.data[i])) {
                continue;
            }
            let pageOrder = row.PageOrder;
            if (file.pageCount !== row.SourceFilePageCount) {
                if (pageOrder !== `1-${row.SourceFilePageCount}`) {
                    throw new Error(`Cannot safely update a custom page order: ${file.name}`);
                }
                pageOrder = `1-${file.pageCount}`;
            }
            const modified = nextTimestamp(date.getTime(), row.LastModified, row.SongModified);
            database.run(
                "UPDATE Files SET FileSize = ?, LastModified = ?, FileHash = ?, SourceFilePageCount = ?, PageOrder = ? WHERE Id = ?",
                [file.data.length, modified, calculateMobileSheetsFileHash(file.data), file.pageCount, pageOrder, row.Id]
            );
            database.run("UPDATE Songs SET LastModified = ? WHERE Id = ?", [modified, row.SongId]);
            replacements.set(row.SongId, Uint8Array.from(file.data));
            changedCount += 1;
        }
        if (changedCount === 0) throw new Error("No replacement PDF differs from the source backup");

        const check = rows(database, "PRAGMA integrity_check");
        if (check.length !== 1 || check[0].integrity_check !== "ok") {
            throw new Error("Updated MobileSheets database failed integrity check");
        }
        const databaseBytes = database.export();
        const chunks = [parsed.prefix, uint64(databaseBytes.length), databaseBytes];
        for (const record of parsed.records) {
            const replacement = replacements.get(record.songId);
            if (replacement) {
                chunks.push(marker, uint64(record.songId), uint64(replacement.length), replacement);
                for (const payload of record.additionalPayloads) {
                    chunks.push(uint64(payload.length), payload);
                }
            } else {
                chunks.push(record.raw);
            }
        }
        chunks.push(endMarker);
        return { fileName, mimeType: "application/octet-stream", data: concat(chunks) };
    } finally {
        database.close();
    }
}
