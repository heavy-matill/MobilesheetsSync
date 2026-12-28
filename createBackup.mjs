const FILE_HASH_SEED = 0xc58f1a7b;
const FILE_MARKER = Uint8Array.of(0x11, 0xde, 0xda, 0x2c, 0x51, 0x61, 0x65, 0x9c);
const FORMAT_MAGIC = Uint8Array.of(0x49, 0x96, 0x02, 0xd7);
const FORMAT_VERSION = 1;
const MOBILE_SHEETS_VERSION = "3.9.54";
const SYMBOL_CATEGORIES = ["standard", "jazz", "jazzcord", "percussion", "user"];
const encoder = new TextEncoder();

export function murmurHash3X86_32(data, seed = 0) {
    if (!(data instanceof Uint8Array)) {
        throw new TypeError("data must be a Uint8Array");
    }
    if (!Number.isInteger(seed)) {
        throw new TypeError("seed must be an integer");
    }

    const bytes = data;
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    let hash = seed >>> 0;
    const blockCount = Math.floor(bytes.length / 4);

    for (let block = 0; block < blockCount; block += 1) {
        const offset = block * 4;
        let value = view.getUint32(offset, true);
        value = Math.imul(value, 0xcc9e2d51);
        value = (value << 15) | (value >>> 17);
        value = Math.imul(value, 0x1b873593);
        hash ^= value;
        hash = (hash << 13) | (hash >>> 19);
        hash = (Math.imul(hash, 5) + 0xe6546b64) >>> 0;
    }

    const tailOffset = blockCount * 4;
    let tail = 0;
    const tailLength = bytes.length & 3;
    if (tailLength >= 3) {
        tail ^= bytes[tailOffset + 2] << 16;
    }
    if (tailLength >= 2) {
        tail ^= bytes[tailOffset + 1] << 8;
    }
    if (tailLength >= 1) {
        tail ^= bytes[tailOffset];
        tail = Math.imul(tail, 0xcc9e2d51);
        tail = (tail << 15) | (tail >>> 17);
        tail = Math.imul(tail, 0x1b873593);
        hash ^= tail;
    }

    hash ^= bytes.length;
    hash ^= hash >>> 16;
    hash = Math.imul(hash, 0x85ebca6b);
    hash ^= hash >>> 13;
    hash = Math.imul(hash, 0xc2b2ae35);
    hash ^= hash >>> 16;
    return hash >>> 0;
}

export function calculateMobileSheetsFileHash(data) {
    return murmurHash3X86_32(data, FILE_HASH_SEED) | 0;
}

export function createBackupWithDatabase({
    libraryName,
    files,
    setlists = [],
    date = new Date(),
    backupName = libraryName,
} = {}, openDatabase, schemaSql) {
    assertNonEmptyString(libraryName, "libraryName");
    assertMaxLength(libraryName, 255, "libraryName");
    if (!Array.isArray(files) || files.length === 0) {
        throw new TypeError("files must be a non-empty array");
    }
    if (!(date instanceof Date) || !Number.isSafeInteger(date.getTime())) {
        throw new TypeError("date must be a valid Date");
    }
    assertNonEmptyString(backupName, "backupName");

    const timestamp = date.getTime();
    const fileName = makeBackupFileName(backupName, date);
    const databaseFile = `${toSlug(libraryName)}.db`;
    const preparedFiles = prepareFiles(files, timestamp);
    const preparedSetlists = prepareSetlists(setlists, preparedFiles.length);
    const database = createDatabase(preparedFiles, preparedSetlists, timestamp, openDatabase, schemaSql);

    const settings = createSettingsXml({
        libraryName,
        databaseFile,
        fileName,
        timestamp,
    });
    const filters = encoder.encode(
        '<?xml version="1.0" encoding="utf-8" standalone="yes"?><UserFilters><Filters><Filter><Name>tempUserFilter</Name><MetronomeFilter>0</MetronomeFilter><AudioFilter>0</AudioFilter><SearchSpinner>0</SearchSpinner><Mode1>0</Mode1><Mode2>0</Mode2><Mode3>0</Mode3><Mode4>0</Mode4><Mode5>0</Mode5><Mode6>0</Mode6><Mode7>0</Mode7><Mode8>0</Mode8><Mode9>0</Mode9><Mode10>0</Mode10></Filter></Filters><Version>1</Version></UserFilters>'
    );
    const symbols = encoder.encode(JSON.stringify(
        Object.fromEntries(SYMBOL_CATEGORIES.map((category) => [
            category,
            { symbol: [] },
        ]))
    ));

    const chunks = [
        FORMAT_MAGIC,
        uint32Buffer(FORMAT_VERSION),
        uint16Buffer(12),
        encoder.encode("not_included"),
        lengthPrefixed(settings),
        lengthPrefixed(filters),
        uint64Buffer(0n),
        lengthPrefixed(symbols),
        uint32Buffer(0),
        lengthPrefixed(database),
    ];

    for (const file of preparedFiles) {
        chunks.push(
            FILE_MARKER,
            uint64Buffer(BigInt(file.id)),
            uint64Buffer(BigInt(file.data.length)),
            file.data
        );
    }
    chunks.push(new Uint8Array(8).fill(0xff));

    return {
        fileName,
        mimeType: "application/octet-stream",
        data: concat(chunks),
    };
}

export function makeBackupFileName(backupName, date) {
    assertNonEmptyString(backupName, "backupName");
    if (!(date instanceof Date) || !Number.isSafeInteger(date.getTime())) {
        throw new TypeError("date must be a valid Date");
    }
    const datePart = date.toISOString().slice(0, 10);
    let backupNameStem = backupName.replace(/\.msb$/i, "");
    const datedSuffix = `_${datePart}`;
    if (backupNameStem.endsWith(datedSuffix) && backupNameStem.length > datedSuffix.length) {
        backupNameStem = backupNameStem.slice(0, -datedSuffix.length);
    }
    return `${toSlug(backupNameStem)}_${datePart}.msb`;
}

export function prepareFiles(files, timestamp) {
    const seenNames = new Set();
    return files.map((file, index) => {
        if (!file || typeof file !== "object") {
            throw new TypeError(`files[${index}] must be an object`);
        }
        assertNonEmptyString(file.name, `files[${index}].name`);
        const fileStem = file.name.replace(/\.pdf$/i, "");
        if (
            file.name !== file.name.trim()
            || /[<>:"\/\\|?*\u0000-\u001f]/.test(file.name)
            || !/\.pdf$/i.test(file.name)
            || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\s*\.)/i.test(file.name)
        ) {
            throw new TypeError(`files[${index}].name must be a PDF filename without a directory`);
        }
        assertMaxLength(file.name, 255, `files[${index}].name`);
        const nameKey = file.name.toLocaleLowerCase("en-US");
        if (seenNames.has(nameKey)) {
            throw new Error(`Duplicate PDF filename: ${file.name}`);
        }
        seenNames.add(nameKey);

        if (!(file.data instanceof Uint8Array)) {
            throw new TypeError(`files[${index}].data must be a Uint8Array`);
        }
        const data = Uint8Array.from(file.data);
        if (data.length < 5 || data[0] !== 0x25 || data[1] !== 0x50
            || data[2] !== 0x44 || data[3] !== 0x46 || data[4] !== 0x2d) {
            throw new TypeError(`files[${index}].data is not a PDF`);
        }

        const metadata = file.metadata ?? {};
        if (typeof metadata !== "object" || Array.isArray(metadata)) {
            throw new TypeError(`files[${index}].metadata must be an object`);
        }
        const title = metadata.title ?? fileStem;
        assertNonEmptyString(title, `files[${index}].metadata.title`);
        assertMaxLength(title, 255, `files[${index}].metadata.title`);
        const artist = metadata.artist ?? "";
        const keywords = metadata.keywords ?? "";
        if (artist !== "") {
            assertNonEmptyString(artist, `files[${index}].metadata.artist`);
            assertMaxLength(artist, 255, `files[${index}].metadata.artist`);
        }
        if (typeof keywords !== "string") {
            throw new TypeError(`files[${index}].metadata.keywords must be a string`);
        }
        assertMaxLength(keywords, 255, `files[${index}].metadata.keywords`);

        const lastModified = file.lastModified ?? timestamp;
        if (!Number.isSafeInteger(lastModified) || lastModified < 0) {
            throw new TypeError(`files[${index}].lastModified must be a non-negative safe integer`);
        }
        const pageCount = file.pageCount ?? 1;
        if (!Number.isSafeInteger(pageCount) || pageCount < 1) {
            throw new TypeError(`files[${index}].pageCount must be a positive safe integer`);
        }
        return {
            id: index + 1,
            name: file.name,
            data,
            title,
            artist,
            keywords,
            lastModified,
            pageCount,
            fileHash: calculateMobileSheetsFileHash(data),
        };
    });
}

export function prepareSetlists(setlists, fileCount) {
    if (!Array.isArray(setlists)) throw new TypeError("setlists must be an array");
    return setlists.map((setlist, index) => {
        if (!setlist || typeof setlist !== "object" || Array.isArray(setlist)) {
            throw new TypeError(`setlists[${index}] must be an object`);
        }
        assertNonEmptyString(setlist.name, `setlists[${index}].name`);
        assertMaxLength(setlist.name, 255, `setlists[${index}].name`);
        if (!Array.isArray(setlist.fileIndexes)) {
            throw new TypeError(`setlists[${index}].fileIndexes must be an array`);
        }
        for (const fileIndex of setlist.fileIndexes) {
            if (!Number.isSafeInteger(fileIndex) || fileIndex < 0 || fileIndex >= fileCount) {
                throw new RangeError(`setlists[${index}].fileIndexes contains an invalid file index`);
            }
        }
        return { name: setlist.name, fileIndexes: [...setlist.fileIndexes] };
    });
}

function createDatabase(files, setlists, timestamp, openDatabase, schemaSql) {
    const database = openDatabase();
    try {
        database.exec(schemaSql);
        database.prepare("INSERT INTO Defaults (Id, Initialized) VALUES (1, 1)").run();

        const insertSong = database.prepare(`
            INSERT INTO Songs (
                Id, Title, Difficulty, LastPage, OrientationLock, Duration,
                CreationDate, LastModified, Keywords, AutoStartAudio, SongId
            ) VALUES (?, ?, 0, 0, 0, 0, ?, ?, ?, 0, 0)
        `);
        const insertFile = database.prepare(`
            INSERT INTO Files (
                Id, SongId, Path, PageOrder, FileSize, LastModified, Source, Type,
                Password, SourceFilePageCount, FileHash, Width, Height
            ) VALUES (?, ?, ?, ?, ?, ?, 1, 1, '', ?, ?, -1, -1)
        `);
        const insertArtist = database.prepare(`
            INSERT INTO Artists (Id, Name, DateCreated, LastModified)
            VALUES (?, ?, ?, ?)
        `);
        const insertArtistSong = database.prepare(`
            INSERT INTO ArtistsSongs (Id, ArtistId, SongId) VALUES (?, ?, ?)
        `);
        const artistIds = new Map();
        let nextArtistId = 1;
        let artistSongId = 1;

        for (const file of files) {
            insertSong.run(
                file.id,
                file.title,
                timestamp,
                timestamp,
                file.keywords
            );
            insertFile.run(
                file.id,
                file.id,
                file.name,
                `1-${file.pageCount}`,
                file.data.length,
                file.lastModified,
                file.pageCount,
                file.fileHash
            );

            if (file.artist) {
                let artistId = artistIds.get(file.artist);
                if (artistId === undefined) {
                    artistId = nextArtistId++;
                    artistIds.set(file.artist, artistId);
                    insertArtist.run(artistId, file.artist, timestamp, timestamp);
                }
                insertArtistSong.run(artistSongId++, artistId, file.id);
            }
        }

        const insertSetlist = database.prepare(`
            INSERT INTO Setlists (Id, Name, LastPage, LastIndex, SortBy, Ascending, DateCreated, LastModified)
            VALUES (?, ?, 0, 0, 0, 1, ?, ?)
        `);
        const insertSetlistSong = database.prepare(`
            INSERT INTO SetlistSong (Id, SetlistId, SongId) VALUES (?, ?, ?)
        `);
        let nextSetlistSongId = 1;
        setlists.forEach((setlist, index) => {
            const id = index + 1;
            insertSetlist.run(id, setlist.name, timestamp, timestamp);
            for (const fileIndex of setlist.fileIndexes) {
                insertSetlistSong.run(nextSetlistSongId++, id, files[fileIndex].id);
            }
        });

        const check = database.prepare("PRAGMA quick_check").get();
        if (check.quick_check !== "ok") {
            throw new Error(`Generated MobileSheets database failed integrity check: ${check.quick_check}`);
        }
        return database.serialize();
    } finally {
        database.close();
    }
}

function createSettingsXml({ libraryName, databaseFile, fileName, timestamp }) {
    const entries = [
        ["string", "storage_dir", ""],
        ["string", "version", MOBILE_SHEETS_VERSION],
        ["string", "custom_group_name", "Custom Group"],
        ["boolean", "first_time_viewing_library", "False"],
        ["boolean", "show_help", "False"],
        ["boolean", "show_terminology", "False"],
        ["boolean", "prefer_classical_terminology", "False"],
        ["long", "last_backup_time", timestamp],
        ["string", "last_backup_name", fileName],
        ["boolean", "backup_include_audio", "False"],
        ["boolean", "backup_include_settings", "False"],
        ["string", "lastDropboxBackupPath", "/"],
        ["boolean", "created_database_defaults_mobilesheets", "True"],
        ["boolean", "restore_clear_files", "True"],
        ["boolean", "restore_restore_settings", "True"],
        ["boolean", "backup_reminder_enabled", "False"],
        ["int", "resume_setlist_id", 0],
        ["int", "resume_load_type", 1],
        ["string", "database_file", databaseFile],
        ["string", "library_name", libraryName],
        ["boolean", "isolate_storage", "True"],
        ["int", "resume_song_index", -1],
        ["int", "resume_page", 0],
        ["int", "resume_song_id", 0],
        ["string", "resume_song_list", ""],
    ];
    const body = entries.map(([type, name, value]) => {
        const safeName = escapeXml(name);
        const safeValue = escapeXml(String(value));
        if (type !== "string") {
            return `<${type} name="${safeName}" value="${safeValue}"/>`;
        }
        return `<${type} name="${safeName}">${safeValue}</${type}>`;
    }).join("");
    return encoder.encode(`<?xml version="1.0" encoding="utf-8" standalone="yes"?><map>${body}</map>`);
}

function escapeXml(value) {
    return value.replace(/[&<>"']/g, (character) => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        "\"": "&quot;",
        "'": "&apos;",
    })[character]);
}

function lengthPrefixed(data) {
    return concat([uint64Buffer(BigInt(data.length)), data]);
}

function uint16Buffer(value) {
    const buffer = new Uint8Array(2);
    new DataView(buffer.buffer).setUint16(0, value);
    return buffer;
}

function uint32Buffer(value) {
    const buffer = new Uint8Array(4);
    new DataView(buffer.buffer).setUint32(0, value);
    return buffer;
}

function uint64Buffer(value) {
    const buffer = new Uint8Array(8);
    new DataView(buffer.buffer).setBigUint64(0, value);
    return buffer;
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

function toSlug(value) {
    const slug = value
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "");
    if (!slug) {
        throw new TypeError("Name must contain at least one letter or number");
    }
    return slug;
}

function assertNonEmptyString(value, name) {
    if (typeof value !== "string" || value.trim() === "") {
        throw new TypeError(`${name} must be a non-empty string`);
    }
}

function assertMaxLength(value, maxLength, name) {
    if (value.length > maxLength) {
        throw new RangeError(`${name} must be at most ${maxLength} characters`);
    }
}
