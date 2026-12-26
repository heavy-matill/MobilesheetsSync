import { createMobileSheetsBackup, createMobileSheetsSyncBackup } from "mobilesheets-db-update/browser";
import "./style.css";

const fileInput = document.querySelector("#file-input");
const dropZone = document.querySelector("#drop-zone");
const rows = document.querySelector("#file-rows");
const count = document.querySelector("#file-count");
const empty = document.querySelector("#empty-state");
const createButton = document.querySelector("#create");
const libraryName = document.querySelector("#library-name");
const sourceBackup = document.querySelector("#source-backup");
const metadataHint = document.querySelector("#metadata-hint");
const status = document.querySelector("#status");
const files = [];
let generating = false;

function render() {
    rows.replaceChildren();
    count.textContent = `${files.length} ${files.length === 1 ? "file" : "files"}`;
    empty.hidden = files.length > 0;
    createButton.disabled = generating || files.length === 0;
    fileInput.disabled = generating;
    libraryName.disabled = generating;
    sourceBackup.disabled = generating;
    metadataHint.textContent = sourceBackup.files.length
        ? "PDF filenames must match the backup. Existing metadata is preserved."
        : "Edit metadata before creating your backup.";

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
            input.disabled = generating || sourceBackup.files.length > 0;
            input.setAttribute("aria-label", `${label} for ${entry.file.name}`);
            input.addEventListener("input", () => { entry[field] = input.value; });
            cell.append(input);
            row.append(cell);
        }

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
            files.push({ file, title: file.name.replace(/\.pdf$/i, ""), artist: "", keywords: "" });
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
    status.textContent = "Creating backup…";
    try {
        const selectedFiles = await Promise.all(files.map(async (entry) => ({
            name: entry.file.name,
            data: new Uint8Array(await entry.file.arrayBuffer()),
            lastModified: entry.file.lastModified,
            metadata: { title: entry.title, artist: entry.artist, keywords: entry.keywords },
        })));
        const backup = sourceBackup.files.length
            ? await createMobileSheetsSyncBackup({
                sourceBackup: new Uint8Array(await sourceBackup.files[0].arrayBuffer()),
                backupName: libraryName.value,
                files: selectedFiles.map(({ name, data }) => ({ name, data })),
            })
            : await createMobileSheetsBackup({ libraryName: libraryName.value, files: selectedFiles });
        const url = URL.createObjectURL(new Blob([backup.data], { type: backup.mimeType }));
        const link = document.createElement("a");
        link.href = url;
        link.download = backup.fileName;
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
        status.textContent = `Created ${backup.fileName}.`;
    } catch (error) {
        status.textContent = `Could not create backup: ${error instanceof Error ? error.message : String(error)}`;
    } finally {
        generating = false;
        render();
    }
});

render();
