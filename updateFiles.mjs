import murmurHash3 from "murmurhash3js"
import fs from "fs"
import Database from "better-sqlite3"
import path from "path"

const pathBackup = "C:/Users/heavy/Dropbox/MobileSheets/"
const pathDb = pathBackup + "mobilesheets.db"
const pathTxt = pathBackup + "mobilesheets_hashcodes.txt"
const pathLib = "./sync/"
const pathNew = "C:/Users/heavy/Dropbox/Brass Project/Noten"
const pathToDropbox = "C:/Users/heavy/Dropbox"

const extensions = ['pdf', 'mp3']

// dont change these
const seed = 0xC58F1A7B
const encoding = "binary"

// read new files from pathNew
const filesNew = fs.readdirSync(pathNew, { recursive: true })
    .filter(file => extensions.some(ext => file.endsWith("." + ext)))
    .map(file => path.join(pathNew, file).replaceAll(/\\/g, "/"));

// create indentifier strings e.g. /path/to/filename.v4.pdf => filename.v
function fileNameCommon(path) {
    return path.split("/").slice(-1)[0].replace(/\.v[0-9]+\.[^\.]+$/, ".v")
}

// read database
const db = new Database(pathDb)
db.pragma('journal_mode = WAL');

// get all files from database
const rowsFilesLib = db.prepare('SELECT * FROM Files').all();
let idMax = rowsFilesLib.length > 0 ? Math.max(...rowsFilesLib.map(row => row.Id)) : 0;
idMax++;

// read hashcode file
const hashcodeFile = fs.readFileSync(pathTxt, 'utf8')
const hashcodeLines = hashcodeFile.split('\n').filter(line => line.trim() !== '');

let songIdsUpdated = [];

// iterate over all files in the database
for (const fDb of rowsFilesLib) {
    const strCommon = fileNameCommon(fDb.Path)
    // find files in the new folder that match the common name
    const foundFiles = filesNew.filter(file => fileNameCommon(file) == strCommon)
    if (foundFiles.length > 0) {
        for (const fNew of foundFiles) {
            // check if version string is higher than the one in the database
            const extDb = fDb.Path.split(".").slice(-1)[0];
            const verDb = Number(fDb.Path.split(".").slice(-2)[0].slice(1));
            const extNew = fNew.split(".").slice(-1)[0];
            const verNew = Number(fNew.split(".").slice(-2)[0].slice(1));
            if (extDb == extNew && verNew > verDb) {

                const newDbPath = path.join(fDb.Path.split("/").slice(0, -1).join("/"), fNew.split("/").slice(-1)[0]).replaceAll(/\\/g, "/")
                const newPath = path.join(pathToDropbox, newDbPath).replaceAll(/\\/g, "/")
                const oldPath = path.join(pathToDropbox, fDb.Path).replaceAll(/\\/g, "/")
                console.log(`Updating file: ${fDb.Path} to ${newDbPath}`)
                // overwrite file
                fs.copyFileSync(fNew, newPath, fs.constants.COPYFILE_FICLONE)
                // TBD: overwrite modification date
                //fs.utimesSync(newPath, new Date(), new Date())
                try {
                    fs.unlinkSync(oldPath)
                }
                catch (err) {
                    console.log(`Error deleting file ${oldPath}: ${err.message}`);
                }

                // gather information on the new file
                const f = fs.readFileSync(fNew, encoding);
                const fHash = murmurHash3.x86.hash32(f, seed);
                const fSize = f.length;
                const fTime = Math.floor(fs.statSync(fNew).mtimeMs);
                //const fTime = Date.now(); // use current time for testing

                // find hashcode Line that matches the old filename
                const iHash = hashcodeLines.findIndex(line => line == fDb.Path);
                if (iHash != -1) {
                    // overwrite path, hash, last modified and file size in the hashcode file
                    hashcodeLines[iHash] = newDbPath;
                    hashcodeLines[iHash + 1] = fHash;
                    hashcodeLines[iHash + 2] = fTime;
                    hashcodeLines[iHash + 3] = fSize;
                }
                songIdsUpdated.push(fDb.SongId)

                // update path, last modified, file size and hash
                db.prepare(`UPDATE Files SET Path = ?, LastModified = ?, FileSize = ?, FileHash = ? WHERE Id = ?`) // Id = ?
                    .run(newDbPath, fTime, fSize, fHash, fDb.Id) // idMax++
                console.log(`Database Updated: ${fDb.Path} to ${newDbPath}`)
            }
        }
    } else {
        //console.log(`File ${strCommon} not found in database`)
    }
}

// write hashcode file
fs.writeFileSync(pathTxt, hashcodeLines.join('\n'), 'utf8')
console.log(`Hashcode file updated: ${pathTxt}`)

// change Song LastModified for updated songs
for (const songId of new Set(songIdsUpdated)) {
    db.prepare(`UPDATE Songs SET LastModified = ? WHERE Id = ?`)
        .run(Date.now(), songId)
    console.log(`Song LastModified updated: ${songId}`)
}

// write and close database
db.close()
console.log(`Database closed: ${pathDb}`)
