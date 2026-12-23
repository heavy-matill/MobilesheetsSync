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

const extensions = ['pdf', 'cho', 'txt']

// dont change these
const seed = 0xC58F1A7B
const encoding = "binary"

let unlinkedFiles = []
let missingFiles = []

// read new files from pathNew
const filesDropbox = fs.readdirSync(pathBackup, { recursive: true })
    .filter(file => extensions.some(ext => file.endsWith("." + ext)))
    .filter(file => !file.endsWith("mobilesheets_hashcodes.txt"))
    .filter(file => !file.endsWith(".db"))
    .map(file => path.join("/MobileSheets/", file).replaceAll(/\\/g, "/"));

unlinkedFiles = filesDropbox;

// read database
const db = new Database(pathDb)
db.pragma('journal_mode = WAL');

// get all files from database
const rowsFilesLib = db.prepare('SELECT * FROM Files').all();
for (const row of rowsFilesLib) {
    if (unlinkedFiles.includes(row.Path)) {
        unlinkedFiles = unlinkedFiles.filter(file => file !== row.Path);
    } else if (!filesDropbox.includes(row.Path)) {
        missingFiles.push(row);
    }
}

// log length of missingFiles and unlinkedFiles
console.log(`Missing files: ${missingFiles.length}`)
console.log(`Unlinked files: ${unlinkedFiles.length}`)
//console.log(missingFiles);
for (const row of missingFiles) {
    const similarPaths = filesDropbox.map(fDrop => [fDrop, stringSimilarity(fDrop.split("/").slice(-1)[0], row.Path.split("/").slice(-1)[0])])
        .filter(val => val[1] > 0.5)
        .sort((a, b) => b[1] - a[1]);
    const prompt = {
        type: 'list',
        name: 'matchedFile',
        message: `Select the best match for the missing file: ${row.Path}`,
        choices: [...similarPaths.map((val) => {
            return { name: `${val[0]} \t (${val[1]})`, value: val[0] }
        }), "Finish", "Skip"],
    }
    const answers = await inquirer.prompt([prompt]);

    const matchedDbFile = answers.matchedFile;

    if (matchedDbFile == "Skip") {
        continue
    } else if (matchedDbFile == "Finish") {
        break
    } else {
        db.prepare(`UPDATE Files SET Path = ? WHERE Id = ?`) // Id = ?
            .run(matchedDbFile, row.Id) // idMax++
        console.log(`Database Updated: ${row.Path} to ${matchedDbFile}`)
    }

}
db.close()
// log number of missing files and unlinked files
console.log({ unlinkedFiles })
if (unlinkedFiles.length) {
    const prompt = {
        type: 'list',
        name: 'remove',
        message: `Remove unlinked files?`,
        choices: ["yes", "no"],
    }
    const answers = await inquirer.prompt([prompt]);

    const removeAnswer = answers.remove;
    if (removeAnswer == "yes") {
        for (const file of unlinkedFiles) {
            fs.unlinkSync(path.join(pathToDropbox, file));
        }
    }
}
