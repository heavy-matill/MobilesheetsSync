# MobileSheets database module

This package provides a Node.js API for reading MobileSheets SQLite databases
and updating file metadata. It has no import-time side effects and opens
databases read-only by default.

## Requirements

- Node.js 22.13 or newer (`node:sqlite` is used)
- A locally accessible MobileSheets `mobilesheets.db` file

## Install from a local checkout

From the website project directory:

```powershell
npm install ..\..\MobilesheetsSync
```

In the website's **server-side** code:

```js
import { openMobileSheetsDatabase } from "mobilesheets-db-update";

const database = openMobileSheetsDatabase(databasePath);
try {
    const files = database.listFiles();
    const collections = database.listCollections();
    const songs = database.getCollectionSongs("Atmungsaktiv");
} finally {
    database.close();
}
```

The API also provides `getCollectionFiles(collectionName)`. Collection names
are passed as SQL parameters rather than interpolated into a query.

To update a file, explicitly open the database as writable and supply the
metadata calculated by the calling application:

```js
const database = openMobileSheetsDatabase(databasePath, { readOnly: false });
try {
    database.updateFileMetadata(fileId, {
        path: "/testMobileSheets/score.pdf",
        lastModified: 1744267535000,
        fileSize: 168209,
        fileHash: 1241453325,
    });
} finally {
    database.close();
}
```

The update is transactional: it updates the selected row in `Files` and its
song's `LastModified` value in `Songs`. Back up the database before enabling
writes.

## Website integration boundary

This is a Node.js package, not a browser script. Import it from server-side
code only; do not bundle it into a client-side Nuxt page. Browsers cannot open
an arbitrary Dropbox-synced path or access Node's built-in SQLite module. A
static Firebase Hosting deployment also has no Node process that can access
the Windows Dropbox folder. A future frontend integration therefore needs a
server/local companion or a browser-specific file-picker implementation.

The package does not search Dropbox, access files, or change any database
until an API method is explicitly called.

## Create a MobileSheets backup

`createMobileSheetsBackup` builds a version 3.9.54-style `.msb` container and
returns the download filename and bytes. It creates a fresh MobileSheets
database, embeds the supplied PDFs, and stores each file's title, optional
artist, and optional keywords.

```js
import { readFile } from "node:fs/promises";
import { createMobileSheetsBackup } from "mobilesheets-db-update";

async function createBackupResponse() {
    const backup = createMobileSheetsBackup({
        libraryName: "test",
        date: new Date("2026-12-23T12:00:00Z"),
        files: [{
            name: "example.pdf",
            data: await readFile("example.pdf"),
            metadata: {
                title: "Example",
                artist: "Example Artist",
                keywords: "concert",
            },
        }],
    });

    return new Response(backup.data, {
        headers: {
            "Content-Type": backup.mimeType,
            "Content-Disposition": `attachment; filename="${backup.fileName}"`,
        },
    });
}
```

`name` must be a basename ending in `.pdf`, and `data` must contain PDF bytes.
The title defaults to the filename without `.pdf`; file size and MobileSheets
hash are calculated automatically. The returned bytes can be sent by a Node
server as an attachment. This package does not add a website button or browser
file picker.

The container framing and schema are based on the supplied MobileSheets
3.9.54 backup. The generated database contains new songs/files and optional
artist links, but does not recreate annotations, setlists, audio, or other
library-specific tables. Restore compatibility has not been verified inside
the MobileSheets app; test with a disposable library before relying on a
generated backup.
