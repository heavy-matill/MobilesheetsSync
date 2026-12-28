const FILE_HASH_SEED = 0xc58f1a7b;
const FILE_MARKER = Uint8Array.of(0x11, 0xde, 0xda, 0x2c, 0x51, 0x61, 0x65, 0x9c);
const FORMAT_MAGIC = Uint8Array.of(0x49, 0x96, 0x02, 0xd7);
const FORMAT_VERSION = 1;
const MOBILE_SHEETS_VERSION = "3.9.54";
const SYMBOL_CATEGORIES = ["standard", "jazz", "jazzcord", "percussion", "user"];
const TEXT_METADATA = ["sortTitle", "keywords", "custom", "custom2"];
const LIST_METADATA = ["artists", "albums", "genres", "sourceTypes", "customGroups",
    "composers", "keys", "signatures", "years", "collections"];
const METADATA_FIELDS = new Set(["title", "artist", "difficulty", "duration", "rating", "tempos",
    ...TEXT_METADATA, ...LIST_METADATA]);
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
        includeAudio: preparedFiles.some((file) => file.audioFiles.length),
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

    const included = new Set();
    for (const file of preparedFiles) {
        const pdf = included.has(file.name) ? new Uint8Array() : file.data;
        included.add(file.name);
        chunks.push(
            FILE_MARKER,
            uint64Buffer(BigInt(file.id)),
            uint64Buffer(BigInt(pdf.length)),
            pdf
        );
        for (const audio of file.audioFiles) {
            const data = included.has(audio.name) ? new Uint8Array() : audio.data;
            included.add(audio.name);
            chunks.push(uint64Buffer(BigInt(data.length)), data);
        }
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
    const seenNames = new Map();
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
        if (!(file.data instanceof Uint8Array)) {
            throw new TypeError(`files[${index}].data must be a Uint8Array`);
        }
        const data = Uint8Array.from(file.data);
        if (data.length < 5 || data[0] !== 0x25 || data[1] !== 0x50
            || data[2] !== 0x44 || data[3] !== 0x46 || data[4] !== 0x2d) {
            throw new TypeError(`files[${index}].data is not a PDF`);
        }
        registerFile(seenNames, file.name, data, "PDF");

        const metadata = file.metadata ?? {};
        if (typeof metadata !== "object" || Array.isArray(metadata)) {
            throw new TypeError(`files[${index}].metadata must be an object`);
        }
        for (const key of Object.keys(metadata)) {
            if (!METADATA_FIELDS.has(key)) throw new TypeError(`Unsupported metadata field: ${key}`);
        }
        const title = metadata.title ?? fileStem;
        assertNonEmptyString(title, `files[${index}].metadata.title`);
        assertMaxLength(title, 255, `files[${index}].metadata.title`);
        const prefix = `files[${index}].metadata`;
        if (metadata.artist !== undefined && metadata.artists !== undefined) {
            throw new TypeError(`${prefix}.artist and artists cannot both be provided`);
        }
        const artist = metadata.artist ?? "";
        if (typeof artist !== "string" || (artist !== "" && artist.trim() === "")) {
            throw new TypeError(`${prefix}.artist must be a non-empty string`);
        }
        assertMaxLength(artist, 255, `${prefix}.artist`);
        const fields = {};
        for (const key of TEXT_METADATA) {
            const value = metadata[key] ?? "";
            if (typeof value !== "string") throw new TypeError(`${prefix}.${key} must be a string`);
            assertMaxLength(value, 255, `${prefix}.${key}`);
            fields[key] = value;
        }
        for (const key of LIST_METADATA) {
            const values = metadata[key] ?? (key === "artists" && artist ? [artist] : []);
            if (!Array.isArray(values)) throw new TypeError(`${prefix}.${key} must be an array`);
            const unique = new Set();
            for (const value of values) {
                assertNonEmptyString(value, `${prefix}.${key} entry`);
                assertMaxLength(value, 255, `${prefix}.${key} entry`);
                if (unique.has(value)) throw new Error(`${prefix}.${key} contains a duplicate value`);
                unique.add(value);
            }
            fields[key] = [...values];
        }
        const difficulty = metadata.difficulty ?? 0;
        assertIntegerRange(difficulty, 0, 0x7fffffff, `${prefix}.difficulty`);
        fields.difficulty = Math.max(0, difficulty - 1);
        fields.duration = metadata.duration ?? 0;
        assertIntegerRange(fields.duration, 0, 0x7fffffff, `${prefix}.duration`);
        fields.rating = metadata.rating ?? 0;
        assertIntegerRange(fields.rating, 0, 5, `${prefix}.rating`);
        fields.tempos = metadata.tempos ?? [];
        if (!Array.isArray(fields.tempos)) throw new TypeError(`${prefix}.tempos must be an array`);
        fields.tempos = fields.tempos.map((tempo) => {
            assertIntegerRange(tempo, 1, 0x7fffffff, `${prefix}.tempos entry`);
            return tempo;
        });

        const lastModified = file.lastModified ?? timestamp;
        if (!Number.isSafeInteger(lastModified) || lastModified < 0) {
            throw new TypeError(`files[${index}].lastModified must be a non-negative safe integer`);
        }
        const pageCount = file.pageCount ?? 1;
        if (!Number.isSafeInteger(pageCount) || pageCount < 1) {
            throw new TypeError(`files[${index}].pageCount must be a positive safe integer`);
        }
        const pageOrder = file.pages ?? `1-${pageCount}`;
        if (typeof pageOrder !== "string" || !/^\d+(?:-\d+)?(?:,\d+(?:-\d+)?)*$/.test(pageOrder)) {
            throw new TypeError(`files[${index}].pages must be a comma-separated list of page numbers or ranges`);
        }
        assertMaxLength(pageOrder, 255, `files[${index}].pages`);
        let selectedPageCount = 0;
        for (const range of pageOrder.split(",")) {
            const [start, end = start] = range.split("-").map(Number);
            if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || end < start || end > pageCount) {
                throw new RangeError(`files[${index}].pages contains an invalid page range`);
            }
            selectedPageCount += end - start + 1;
            if (!Number.isSafeInteger(selectedPageCount) || selectedPageCount > 65535) {
                throw new RangeError(`files[${index}].pages exceeds the supported page count`);
            }
        }
        const audioFiles = file.audioFiles ?? [];
        if (!Array.isArray(audioFiles)) throw new TypeError(`files[${index}].audioFiles must be an array`);
        const audio = audioFiles.map((item, audioIndex) => {
            const name = `files[${index}].audioFiles[${audioIndex}]`;
            if (!item || typeof item !== "object" || Array.isArray(item)) throw new TypeError(`${name} must be an object`);
            assertNonEmptyString(item.name, `${name}.name`);
            assertMaxLength(item.name, 255, `${name}.name`);
            if (item.name !== item.name.trim() || item.name.endsWith(".") || /[<>:"\/\\|?*\u0000-\u001f]/.test(item.name)
                || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\s*\.|$)/i.test(item.name)) {
                throw new TypeError(`${name}.name must be a filename without a directory`);
            }
            if (!(item.data instanceof Uint8Array) || item.data.length === 0) {
                throw new TypeError(`${name}.data must be a non-empty Uint8Array`);
            }
            const audioData = Uint8Array.from(item.data);
            registerFile(seenNames, item.name, audioData, "audio");
            assertIntegerRange(item.durationMs, 1, 0x7fffffff, `${name}.durationMs`);
            const audioLastModified = item.lastModified ?? timestamp;
            if (!Number.isSafeInteger(audioLastModified) || audioLastModified < 0) {
                throw new TypeError(`${name}.lastModified must be a non-negative safe integer`);
            }
            return { name: item.name, data: audioData, durationMs: item.durationMs,
                lastModified: audioLastModified, fileHash: calculateMobileSheetsFileHash(audioData) };
        });
        return {
            id: index + 1,
            name: file.name,
            data,
            title,
            artist,
            ...fields,
            lastModified,
            pageCount,
            pageOrder,
            selectedPageCount,
            audioFiles: audio,
            fileHash: calculateMobileSheetsFileHash(data),
        };
    });
}

function registerFile(seen, name, data, kind) {
    const key = name.toLocaleLowerCase("en-US");
    const existing = seen.get(key);
    if (existing && (existing.name !== name || existing.kind !== kind || existing.data.length !== data.length
        || !existing.data.every((byte, index) => byte === data[index]))) {
        throw new Error(`Duplicate ${kind} filename: ${name}`);
    }
    if (!existing) seen.set(key, { name, data, kind });
}

function assertIntegerRange(value, min, max, name) {
    if (!Number.isInteger(value) || value < min || value > max) {
        throw new RangeError(`${name} must be an integer between ${min} and ${max}`);
    }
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
                CreationDate, LastModified, Keywords, AutoStartAudio, SongId,
                Custom, Custom2, Stars, SortTitle
            ) VALUES (?, ?, ?, 0, 0, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?)
        `);
        const insertFile = database.prepare(`
            INSERT INTO Files (
                Id, SongId, Path, PageOrder, FileSize, LastModified, Source, Type,
                Password, SourceFilePageCount, FileHash, Width, Height
            ) VALUES (?, ?, ?, ?, ?, ?, 1, 1, '', ?, ?, -1, -1)
        `);
        const categories = [
            ["artists", "Artists", "Name", "ArtistsSongs", "ArtistId"],
            ["albums", "Books", "Title", "BookSongs", "BookId"],
            ["genres", "Genres", "Type", "GenresSongs", "GenreId"],
            ["sourceTypes", "SourceType", "Type", "SourceTypeSongs", "SourceTypeId"],
            ["customGroups", "CustomGroup", "Name", "CustomGroupSongs", "GroupId"],
            ["composers", "Composer", "Name", "ComposerSongs", "ComposerId"],
            ["keys", "Key", "Name", "KeySongs", "KeyId"],
            ["signatures", "Signature", "Name", "SignatureSongs", "SignatureId"],
            ["years", "Years", "Name", "YearsSongs", "YearId"],
            ["collections", "Collections", "Name", "CollectionSong", "CollectionId"],
        ].map(([field, table, column, links, foreignKey]) => ({
            field,
            insert: database.prepare(`INSERT INTO "${table}" (Id, "${column}", DateCreated, LastModified) VALUES (?, ?, ?, ?)`),
            link: database.prepare(`INSERT INTO "${links}" (Id, "${foreignKey}", SongId) VALUES (?, ?, ?)`),
            ids: new Map(),
            nextLinkId: 1,
        }));
        const insertTempo = database.prepare("INSERT INTO Tempos (Id, SongId, Tempo, TempoIndex) VALUES (?, ?, ?, ?)");
        const insertAudio = database.prepare(`
            INSERT INTO AudioFiles (Id, SongId, Title, File, FileSource, StartPos, EndPos,
                FileSize, LastModified, FullDuration, AudioFileHash)
            VALUES (?, ?, ?, ?, 1, 0, ?, ?, ?, ?, ?)
        `);
        let nextTempoId = 1;
        let nextAudioId = 1;

        for (const file of files) {
            insertSong.run(
                file.id,
                file.title,
                file.difficulty,
                file.duration,
                timestamp,
                timestamp,
                file.keywords,
                file.custom,
                file.custom2,
                file.rating,
                file.sortTitle
            );
            insertFile.run(
                file.id,
                file.id,
                file.name,
                file.pageOrder,
                file.data.length,
                file.lastModified,
                file.pageCount,
                file.fileHash
            );

            for (const category of categories) {
                for (const value of file[category.field]) {
                    let id = category.ids.get(value);
                    if (id === undefined) {
                        id = category.ids.size + 1;
                        category.ids.set(value, id);
                        category.insert.run(id, value, timestamp, timestamp);
                    }
                    category.link.run(category.nextLinkId++, id, file.id);
                }
            }
            file.tempos.forEach((tempo, index) => insertTempo.run(nextTempoId++, file.id, tempo, index));
            for (const audio of file.audioFiles) {
                insertAudio.run(nextAudioId++, file.id, audio.name, audio.name, audio.durationMs,
                    audio.data.length, audio.lastModified, audio.durationMs, audio.fileHash);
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

function createSettingsXml({ libraryName, databaseFile, fileName, timestamp, includeAudio }) {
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
        ["boolean", "backup_include_audio", includeAudio ? "True" : "False"],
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
