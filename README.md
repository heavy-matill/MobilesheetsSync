# MobileSheets backup tools

Create a MobileSheets-style `.msb` backup in a browser or Node.js. The browser
version takes PDF bytes and metadata supplied by your website; it does not
access Firebase, Dropbox, or any backend itself.

## Run the frontend example

```powershell
npm install --ignore-scripts
npm run example
```

Open the address printed by Vite, drop or select PDFs, edit their metadata,
and choose **Create backup**. Generation and download happen locally in your
browser. `npm run build:example` produces a static site in `example/dist`.
Vite's development server only serves the files; it does not process PDFs.

`--ignore-scripts` avoids building the old command-line scripts' native
development dependencies, which the example does not need. Those legacy
scripts require their native dependencies to be built before use.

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

Use a bundler such as Vite to bundle the package and its dependencies. The
SQLite WebAssembly binary is embedded in the bundle: no SQLite server, CDN, or
separately hosted WASM file is required. The browser must support WebAssembly.
The package keeps PDFs and the generated backup in memory, so very large
selections can exceed device memory.

## Node.js API

The original synchronous Node API is still available from the package root:

```js
import { createMobileSheetsBackup, openMobileSheetsDatabase } from "mobilesheets-db-update";
```

`openMobileSheetsDatabase(path)` opens a local database read-only by default;
pass `{ readOnly: false }` to explicitly enable `updateFileMetadata`. Close
the connection with `database.close()`. This API requires Node.js 22.13 or
newer and is not available in the browser. The Node backup API retains its
original single-page default; use the browser entry to automatically detect
PDF page counts.

## Compatibility

The container framing and schema are based on a MobileSheets 3.9.54 backup.
The generated database contains new songs/files and optional artist links,
but leaves annotations, setlists, audio, and other per-library data empty.
Restore compatibility has not been verified inside MobileSheets; test with a
disposable library before relying on a generated backup.

The browser schema is generated from `mobilesheets-schema.sql`. If that file
changes, regenerate `schema.mjs` as a JavaScript string export; the test suite
checks that the two versions match.
