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
Setlist indexes preserve order. Titles, artist and keywords are supported.
PDF page counts are detected automatically. NUL and supplementary Unicode
characters are currently rejected in package text.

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

Open the address printed by Vite, drop or select PDFs, edit their metadata,
and choose **Create backup**. To update an existing library for synchronization,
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

Use a bundler such as Vite to bundle the package and its dependencies. The
SQLite WebAssembly binary is embedded in the bundle: no SQLite server, CDN, or
separately hosted WASM file is required. The browser must support WebAssembly.
The package keeps PDFs and the generated backup in memory, so very large
selections can exceed device memory.

## Node.js API

The synchronous Node backup API is available from the package root:

```js
import { createMobileSheetsBackup } from "mobilesheets-db-update";
```

This API requires Node.js 22.13 or newer and is not available in the browser.
It retains its original single-page default; use the browser entry to
automatically detect PDF page counts.
The package root also exports the asynchronous `createMobileSheetsSyncBackup`
API with the same arguments as the browser entry.

## Compatibility

The container framing and schema are based on a MobileSheets 3.9.54 backup.
An updated backup based on an existing library was successfully synchronized
in the app for the supplied test library. Other versions and layouts are not
guaranteed to work.
The generated database contains new songs/files, optional artist links and
setlists, but leaves annotations, audio, and other per-library data empty.
Standalone new-library backup compatibility has not been verified inside
MobileSheets; test with a disposable library before relying on it.

The browser schema is generated from `mobilesheets-schema.sql`. If that file
changes, regenerate `schema.mjs` as a JavaScript string export; the test suite
checks that the two versions match.
