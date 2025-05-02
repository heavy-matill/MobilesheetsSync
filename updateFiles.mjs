import murmurHash3 from "murmurhash3js"
import fs from "fs"
import Database from "better-sqlite3"
import path from "path"
import { stringSimilarity } from "string-similarity-js";
import inquirer from "inquirer";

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

function sameExtension(file1, file2) {
    const ext1 = file1.split(".").slice(-1)[0].toLowerCase();
    const ext2 = file2.split(".").slice(-1)[0].toLowerCase();
    return ext1 === ext2;
}

function updatePath(fDb, fNew) {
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


async function matchManuallyBySimilarity() {
    let allSimilarities = [];
    // iterate over all new files
    for (const fNew of filesNew) {
        const similarities = rowsFilesLib.filter(fDb => sameExtension(fDb.Path, fNew))
            .map(fDb => [fDb, stringSimilarity(fNew.split("/").slice(-1)[0], fDb.Path.split("/").slice(-1)[0])])
            .filter(a => a[1] > 0.5)
            .sort((a, b) => b[1] - a[1]);
        // skip if filter returns empty array
        if (similarities.length == 0)
            continue;
        const bestSimilarity = similarities[0][1];
        // only process matches where files are not identical
        if (bestSimilarity == 1)
            continue;
        allSimilarities.push([fNew, similarities]);
    }

    function sortAllSimilarities(allSimilarities) {
        return allSimilarities.sort((a, b) => {
            const aFirst = a[1][0][1];
            const bFirst = b[1][0][1];
            return bFirst - aFirst;
        })
    }

    // remove empty similarities
    allSimilarities = allSimilarities.filter(similarities => similarities[1].length > 0)
    while (allSimilarities.length) {
        // sort all similarities by similarity of first entry 
        sortAllSimilarities(allSimilarities)
        console.log(allSimilarities[0][1])
        // prompt user for the best match
        const fNewKey = allSimilarities[0][0]
        const keySimilarities = allSimilarities[0][1]
        //let i = 1;
        //for (const [file, similarity] of Object.entries(bestSimilarity)) {
        //    console.log(`${i++}:\t ${file} \t (${similarity})`)
        //const bestSimilarityFile = Object.entries(bestSimilarity)[0][0]
        const prompt = {
            type: 'list',
            name: 'matchedFile',
            message: `${allSimilarities.length}: Select the best match for the new file ${fNewKey}`,
            choices: [...keySimilarities.map((fileSim) => {
                return { name: `${fileSim[0].Path} \t (${fileSim[1]})`, value: fileSim[0] }
            }), "Finish", "Skip"],
        }
        const answers = await inquirer.prompt([prompt]);

        const matchedDbFile = answers.matchedFile;

        if (matchedDbFile == "Skip") {
            console.log("Skipping file")
            allSimilarities = allSimilarities.slice(1)
        } else if (matchedDbFile == "Finish") {
            console.log("Finishing")
            allSimilarities = [];
        } else {
            updatePath(matchedDbFile, fNewKey);
            // remove matched files from all similarities
            allSimilarities = allSimilarities.slice(1).map(similarities => [similarities[0],
            similarities[1].filter(entry => entry[0].Path != matchedDbFile.Path)]
            );
            // remove empty similarities
            allSimilarities = allSimilarities.filter(similarities => similarities[1].length > 0)
        }
    }
}

function matchAutomatically() {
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

                    updatePath(fDb, fNew);
                }
            }
        } else {
            //console.log(`File ${strCommon} not found in database`)
        }
    }
}

// select whether to match automatically or manually
const { matchType } = await inquirer.prompt({
    type: 'list',
    name: 'matchType',
    message: 'Select the match type',
    choices: ['Automatically', 'Manually'],
});
if (matchType == "Automatically") {
    matchAutomatically()
} else {
    await matchManuallyBySimilarity().catch(console.error);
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

