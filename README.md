# MobileSheets backup tools

Create a MobileSheets-style `.msb` backup in a browser or Node.js. The browser
version takes PDF bytes and metadata supplied by your website; it does not
access Firebase, Dropbox, or any backend itself.

## Experimental song and setlist imports

The browser and Node.js entries also provide `createMobileSheetsImport` to
create a MobileSheets `.msf` package instead of a library backup:

```js
import { createMobileSheetsImport } from "mobilesheets-db-update/browser";

const result = await createMobileSheetsImport({
    importName: "concert",
    files: [
        { name: "first.pdf", data: firstPdfBytes, metadata: { title: "First", artist: "Artist", keywords: "concert" } },
        { name: "second.pdf", data: secondPdfBytes, metadata: { title: "Second" } },
    ],
    setlists: [{ name: "Concert", fileIndexes: [1, 0] }],
});
```

Download `result.data` using the same approach shown below. In MobileSheets,
use **Import > Local File** rather than restoring a backup. Omit `setlists`
to package songs without a setlist. If setlists are supplied, every file must
belong to at least one; empty setlists and duplicate setlist names are rejected.
Setlist indexes preserve order. Metadata, selected PDF pages and audio files
are supported as described below. PDF page counts are detected automatically.
NUL and supplementary Unicode characters are currently rejected in package text.

For songs that are only partly included in setlists, use the plural API:

```js
import { createMobileSheetsImports } from "mobilesheets-db-update/browser";

const packages = await createMobileSheetsImports({
    importName: "concert",
    files: [
        { name: "listed.pdf", data: listedPdfBytes, metadata: { title: "Listed" } },
        { name: "standalone.pdf", data: standalonePdfBytes, metadata: { title: "Standalone" } },
    ],
    setlists: [{ name: "Concert", fileIndexes: [0] }],
});
```

`packages` contains two MSF files in this case: one for the setlists and their
songs, and one for the remaining songs. Download and import **both** files.
When no split is needed it contains one file, identical to the single-file API.
MobileSheets ignored a second section when tested with a combined MSF, so this
API does not assume mixed sections are supported. Both generated files were
imported into a Windows test library, with the standalone song left out of the
setlist.

**Experimental:** A two-song, two-setlist package was imported into a Windows
MobileSheets test library; the song titles, artists and setlist membership and
order were checked. A song shared between setlists prompted a conflict, where
choosing the existing song without changes retained it in both lists. Other
conflict behavior and app versions are not guaranteed. Test in a disposable
library and retain a separate original backup. The example page offers an
import mode with one optional setlist and per-song membership checkboxes.

## Run the frontend example

```powershell
npm install
npm run example
```

Open the address printed by Vite, drop or select PDFs, edit their metadata
and optionally expand **More metadata & media** to select PDF pages and audio.
Use **Add another song from this PDF** to create separate songs from different
page ranges. Audio duration is read by the browser, which must support the
selected audio format. Choose **Create backup** or **Create import**.
To update an existing library for synchronization,
also select a recent MobileSheets backup and choose replacement PDFs whose
filenames match the files in that backup. In this mode, existing song metadata
is preserved rather than edited. Generation and download happen locally in your
browser. `npm run build:example` produces a static site in `example/dist`.
Vite's development server only serves the files; it does not process PDFs.

## Use in a website

Install the package into your website. For the local checkout:

```powershell
npm install ..\..\MobilesheetsSync
```

Import the explicit browser entry from client-side code. For example, after
the website has obtained PDF bytes and metadata from its own Firebase calls:

```js
import { createMobileSheetsBackup } from "mobilesheets-db-update/browser";

async function downloadBackup(pdfBytes, metadata) {
    const backup = await createMobileSheetsBackup({
        libraryName: "My library",
        files: [{
            name: "score.pdf",
            data: new Uint8Array(pdfBytes),
            metadata: {
                title: metadata.title,
                artist: metadata.artist,
                keywords: metadata.keywords,
            },
        }],
    });

    const url = URL.createObjectURL(new Blob([backup.data], { type: backup.mimeType }));
    const link = document.createElement("a");
    link.href = url;
    link.download = backup.fileName;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
```

`data` must be a `Uint8Array` of PDF bytes; the browser entry is asynchronous.
An optional `lastModified` is a timestamp in milliseconds. The title defaults
to the filename without `.pdf`. The browser entry reads each PDF's page count,
and computes its size and MobileSheets hash automatically. It rejects
unreadable or encrypted PDFs. `date` and `backupName` can optionally control
the output filename; see [browser.d.ts](./browser.d.ts).

### Metadata, pages and audio

These options apply to new backups and MSF imports (not backup synchronization):

```js
{
    name: "songbook.pdf",
    data: pdfBytes,
    pages: "2-3,5",
    audioFiles: [{ name: "practice.mp3", data: audioBytes, durationMs: 120000 }],
    metadata: {
        title: "Song",
        artists: ["Artist A", "Artist B"],
        albums: ["Album"],
        genres: ["Jazz"],
        composers: ["Composer"],
        sourceTypes: ["Book"],
        customGroups: ["Band"],
        keys: ["C"],
        signatures: ["4/4"],
        years: ["2022"],
        collections: ["Favorites"],
        sortTitle: "Song",
        keywords: "concert",
        custom: "Custom value",
        custom2: "Another value",
        difficulty: 8,
        duration: 180,
        rating: 4,
        tempos: [120, 140],
    },
}
```

List fields are arrays of non-empty strings; duplicate entries in a list are
rejected. The original `artist` string remains supported, but cannot be supplied
together with `artists`. Text fields are limited to 255 characters. Unknown
metadata fields are rejected. `difficulty` uses the CSV import's one-based
value: 1 is the first level, and 0 also selects that default level. `duration`
is a non-negative integer number of seconds, `rating` is an integer from 0 to 5,
and `tempos` are positive integer BPM values.

`pages` is a comma-separated sequence of one-based page numbers or ascending
ranges, such as `1-3,5`. It defaults to all pages and is checked against the
source PDF. To create multiple songs from one PDF, provide separate `files`
entries with the same exact filename and bytes and their respective page ranges.
Entries with the same filename but different bytes, or names differing only in
case, are rejected.

Audio attachments need a filename, bytes and a positive integer `durationMs` in
milliseconds; they are embedded, not references to paths on the destination
device. Supply a format supported by MobileSheets. An optional `lastModified`
is a timestamp in milliseconds. Filenames shared across songs must have identical
bytes. Setlist membership is supplied through the `setlists` option.

Optional `setlists` reference the zero-based indexes of `files`, for example
`setlists: [{ name: "Concert", fileIndexes: [1, 0, 1] }]`. Each file becomes a
separate MobileSheets song. Indexes preserve the requested order and repeats;
an index outside `files` is rejected. Empty setlists are allowed.

### Update an existing backup

Use the existing backup as a template when synchronizing changed PDFs into
the same MobileSheets library:

```js
import { createMobileSheetsSyncBackup } from "mobilesheets-db-update/browser";

const backup = await createMobileSheetsSyncBackup({
    sourceBackup: new Uint8Array(existingBackupBytes),
    files: [{ name: "score.pdf", data: new Uint8Array(updatedPdfBytes) }],
    backupName: "updated_library",
});
```

Download `backup.data` as shown above, then select it under **Synchronize
library > Synchronize with a backup file**. Filenames must match exactly apart
from case and Unicode normalization, and each filename must identify one
embedded PDF belonging to a song with one file. Song identities, metadata,
annotations, setlists and unrelated files are retained from the source backup.
The source bytes are not modified. Files with custom page order cannot be
replaced with PDFs having a different page count. Unmatched, ambiguous, and
unchanged selections are reported as errors. Use a recent source backup and
keep a separate original copy.

Use a bundler such as Vite to bundle the package and its dependencies. SQLite
is loaded only when creating or updating a backup. With Vite, an MSF-only
build excludes SQLite; when backups are used, SQLite is emitted as a separate
JavaScript chunk that must be deployed with the site. Its WebAssembly binary is
embedded in that chunk, so no SQLite server, CDN, or separate WASM file is
required. Backup operations require WebAssembly support. The package keeps PDFs
and generated output in memory, so very large selections can exceed device memory.

## Node.js API

The synchronous Node backup API is available from the package root:

```js
import { createMobileSheetsBackup } from "mobilesheets-db-update";
```

This API requires Node.js 22.13 or newer and is not available in the browser.
It retains its original single-page default; use the browser entry to
automatically detect PDF page counts. For a multi-page PDF passed to the
synchronous Node backup API, specify `pageCount` on the file entry.
The package root also exports the asynchronous `createMobileSheetsSyncBackup`
API with the same arguments as the browser entry.

## Compatibility

The container framing and schema are based on a MobileSheets 3.9.54 backup.
An updated backup based on an existing library was successfully synchronized
in the app for the supplied test library. Other versions and layouts are not
guaranteed to work.
Generated backups support the metadata and media above, but leave annotations
and other per-library data empty. A generated backup with metadata, page ranges
and shared audio was restored in a disposable Windows MobileSheets library;
test with your own disposable library before relying on it.

The browser schema is generated from `mobilesheets-schema.sql`. If that file
changes, regenerate `schema.mjs` as a JavaScript string export; the test suite
checks that the two versions match.
