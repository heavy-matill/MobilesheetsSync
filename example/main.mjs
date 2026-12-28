import { createMobileSheetsBackup, createMobileSheetsImports, createMobileSheetsSyncBackup } from "mobilesheets-db-update/browser";
import "./style.css";

const fileInput = document.querySelector("#file-input");
const dropZone = document.querySelector("#drop-zone");
const rows = document.querySelector("#file-rows");
const count = document.querySelector("#file-count");
const empty = document.querySelector("#empty-state");
const createButton = document.querySelector("#create");
const libraryName = document.querySelector("#library-name");
const sourceBackup = document.querySelector("#source-backup");
const outputMode = document.querySelector("#output-mode");
const backupOptions = document.querySelector("#backup-options");
const importOptions = document.querySelector("#import-options");
const setlistName = document.querySelector("#setlist-name");
const setlistHeading = document.querySelector("#setlist-heading");
const outputDescription = document.querySelector("#output-description");
const metadataHint = document.querySelector("#metadata-hint");
const status = document.querySelector("#status");
const downloads = document.querySelector("#downloads");
const files = [];
let downloadUrls = [];
let generating = false;

function render() {
    const isImport = outputMode.value === "import";
    const updatingBackup = !isImport && sourceBackup.files.length > 0;
    rows.replaceChildren();
    count.textContent = `${files.length} ${files.length === 1 ? "file" : "files"}`;
    empty.hidden = files.length > 0;
    createButton.disabled = generating || files.length === 0;
    fileInput.disabled = generating;
    libraryName.disabled = generating;
    sourceBackup.disabled = generating || isImport;
    outputMode.disabled = generating;
    setlistName.disabled = generating || !isImport;
    backupOptions.hidden = isImport;
    importOptions.hidden = !isImport;
    setlistHeading.hidden = !isImport;
    outputDescription.textContent = isImport ? "Creates one or two experimental .msf import packages." : "Creates an .msb file on your device.";
    createButton.textContent = isImport ? "Create import" : "Create backup";
    metadataHint.textContent = updatingBackup
        ? "PDF filenames must match the backup. Existing metadata is preserved."
        : "Edit metadata before creating your file.";

    for (const entry of files) {
        const row = document.createElement("tr");
        const name = document.createElement("td");
        name.className = "file-name";
        name.textContent = entry.file.name;
        row.append(name);

        for (const [field, label] of [["title", "Title"], ["artist", "Artist"], ["keywords", "Keywords"]]) {
            const cell = document.createElement("td");
            const input = document.createElement("input");
            input.value = entry[field];
            input.maxLength = 255;
            input.disabled = generating || updatingBackup;
            input.setAttribute("aria-label", `${label} for ${entry.file.name}`);
            input.addEventListener("input", () => { entry[field] = input.value; });
            cell.append(input);
            row.append(cell);
        }

        const setlistCell = document.createElement("td");
        setlistCell.hidden = !isImport;
        const include = document.createElement("input");
        include.type = "checkbox";
        include.checked = entry.inSetlist;
        include.disabled = generating;
        include.setAttribute("aria-label", `Include ${entry.file.name} in setlist`);
        include.addEventListener("change", () => { entry.inSetlist = include.checked; });
        setlistCell.append(include);
        row.append(setlistCell);

        const cell = document.createElement("td");
        const remove = document.createElement("button");
        remove.type = "button";
        remove.disabled = generating;
        remove.className = "remove";
        remove.textContent = "×";
        remove.setAttribute("aria-label", `Remove ${entry.file.name}`);
        remove.addEventListener("click", () => {
            files.splice(files.indexOf(entry), 1);
            status.textContent = "";
            render();
        });
        cell.append(remove);
        row.append(cell);
        rows.append(row);
    }
}

function addFiles(selection) {
    if (generating) return;
    const errors = [];
    for (const file of selection) {
        if (!/\.pdf$/i.test(file.name)) {
            errors.push(`${file.name}: select a PDF file.`);
        } else if (files.some((entry) => entry.file.name.toLocaleLowerCase("en-US") === file.name.toLocaleLowerCase("en-US"))) {
            errors.push(`${file.name}: already added.`);
        } else {
            files.push({ file, title: file.name.replace(/\.pdf$/i, ""), artist: "", keywords: "", inSetlist: true });
        }
    }
    status.textContent = errors.join(" ");
    render();
}

fileInput.addEventListener("change", () => {
    addFiles(fileInput.files);
    fileInput.value = "";
});
sourceBackup.addEventListener("change", render);
outputMode.addEventListener("change", render);

for (const eventName of ["dragenter", "dragover"]) {
    dropZone.addEventListener(eventName, (event) => {
        event.preventDefault();
        dropZone.classList.add("dragging");
    });
}
dropZone.addEventListener("dragleave", (event) => {
    if (!dropZone.contains(event.relatedTarget)) dropZone.classList.remove("dragging");
});
dropZone.addEventListener("drop", (event) => {
    event.preventDefault();
    dropZone.classList.remove("dragging");
    addFiles(event.dataTransfer.files);
});

createButton.addEventListener("click", async () => {
    generating = true;
    render();
    status.textContent = "Creating file…";
    downloads.replaceChildren();
    for (const url of downloadUrls) URL.revokeObjectURL(url);
    downloadUrls = [];
    try {
        const selectedFiles = await Promise.all(files.map(async (entry) => ({
            name: entry.file.name,
            data: new Uint8Array(await entry.file.arrayBuffer()),
            lastModified: entry.file.lastModified,
            metadata: { title: entry.title, artist: entry.artist, keywords: entry.keywords },
        })));
        const setlistIndexes = files.flatMap((entry, index) => entry.inSetlist ? [index] : []);
        if (outputMode.value === "import" && setlistName.value.trim() && setlistIndexes.length === 0) {
            throw new Error("Select at least one file for the named setlist.");
        }
        const outputs = outputMode.value === "import"
            ? await createMobileSheetsImports({
                importName: libraryName.value,
                files: selectedFiles,
                setlists: setlistName.value.trim()
                    ? [{ name: setlistName.value.trim(), fileIndexes: setlistIndexes }]
                    : [],
            })
            : sourceBackup.files.length
            ? [await createMobileSheetsSyncBackup({
                sourceBackup: new Uint8Array(await sourceBackup.files[0].arrayBuffer()),
                backupName: libraryName.value,
                files: selectedFiles.map(({ name, data }) => ({ name, data })),
            })]
            : [await createMobileSheetsBackup({ libraryName: libraryName.value, files: selectedFiles })];
        for (const output of outputs) {
            const url = URL.createObjectURL(new Blob([output.data], { type: output.mimeType }));
            downloadUrls.push(url);
            const link = document.createElement("a");
            link.href = url;
            link.download = output.fileName;
            link.textContent = `Download ${output.fileName}`;
            downloads.append(link);
        }
        if (outputs.length === 1) downloads.firstElementChild.click();
        status.textContent = outputs.length === 1
            ? `Created ${outputs[0].fileName}.`
            : "Created two files. Download and import both into MobileSheets.";
    } catch (error) {
        downloads.replaceChildren();
        for (const url of downloadUrls) URL.revokeObjectURL(url);
        downloadUrls = [];
        status.textContent = `Could not create file: ${error instanceof Error ? error.message : String(error)}`;
    } finally {
        generating = false;
        render();
    }
});

render();
