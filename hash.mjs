import murmurHash3 from "murmurhash3js"
import fs from "fs"

const seed = 0xC58F1A7B
const path = "./sync/Auralnauts - Wedding March - Tuba.v5.pdf"
const pathForDb = "/testMobileSheets" + path.slice(1)

const encodings = [
    'hex',
    'utf8',
    'utf16le',
    'ascii',
    'base64',
    'latin1',
    'binary',
    //null  // for Buffer
];
let f = fs.readFileSync(path, "binary");
encodings.forEach(encoding => {
    try {
        f = fs.readFileSync(path, encoding);
        //console.log(`Encoding: ${encoding || 'Buffer'}`);
        const hash = murmurHash3.x86.hash32(f, seed);
        if (hash == 1241453325) {
            console.log(`Hash: ${hash} is correct with encoding: ${encoding}`);
            if (f.length == 168209)
                console.log(`Length: ${f.length} is correct with encoding: ${encoding}`);
        }
        //console.log(`Hash: ${murmurHash3.x86.hash32(f, seed)} =? 1241453325`);
    } catch (err) {
        console.log(`Error with encoding ${encoding}: ${err.message}`);
    }
});

const encoding = "binary"
f = fs.readFileSync(path, encoding);
const hash = murmurHash3.x86.hash32(f, seed);
console.log(`Hash: ${hash}`);
console.log(f.length)
// LastModified
var stats = fs.statSync(path);
var mtimeMs = stats.mtimeMs;
console.log(`LastModified: ${mtimeMs} != 1744267535000`);
// SourceFilePageCount ? -> PageOrder ?

// open mobilesheets.db
import sqlite3 from "sqlite3"
const db = new sqlite3.Database("./sync/mobilesheets.db", (err) => {
    if (err) {
        console.error(err.message);
    }
    console.log('Connected to the mobile sheets database.');
})

// find file where path contains "Gallowstreet - Asterix - Sousaphone.**.pdf"
// and edit path to "Gallowstreet - Asterix - Sousaphone.v7.pdf"

updteFile = (oldPath, newPath) => {
    const ext = oldPath.split(".").slice(-1)[0];
    const ver = oldPath.split(".").slice(-2)[0];
    db.all(`
    SELECT f.Id, f.Path, f.LastModified, f.FileSize, f.FileHash, f.SourceFilePageCount, f.PageOrder
    FROM Files f
    WHERE f.Path LIKE '%${oldPath.split("/")[-1].replace(``/\.v[0-9]*\/g)}%'
`, [], (err, rows) => {
        if (err) {
            console.error(err.message);
            return;
        }
        rows.forEach(row => {
            console.log(`Id: ${row.Id}, Path: ${row.Path}`);
            db.run(`UPDATE Files 
            SET Path = ?, LastModified = ?, FileSize = ?, FileHash = ?
            WHERE Id = ?`,
                [`${pathForDb}`, Math.floor(mtimeMs), f.length, hash, row.Id],
                function (err) {
                    if (err) {
                        console.error(err.message);
                    } else {
                        console.log(`Updated file with Id: ${row.Id} to Path: ${pathForDb}`);
                    }
                });
        });
    });
}

// find Songs in Collection "Atmungsaktiv"
db.all(`
    SELECT DISTINCT s.Title
    FROM Songs s
    JOIN CollectionSong cs ON s.Id = cs.SongId
    JOIN Collections c ON c.Id = cs.CollectionId
    WHERE c.Name = 'Atmungsaktiv'
    ORDER BY s.Title
`, [], (err, rows) => {
    if (err) {
        console.error(err.message);
        return;
    }
    console.log("\nSongs in Atmungsaktiv collection:");
    rows.forEach(row => {
        console.log(row.Title);
    });
});

// find Files in Collection "Atmungsaktiv"
db.all(`
    SELECT DISTINCT f.Path
    FROM Files f
    JOIN Songs s ON f.SongId = s.Id
    JOIN CollectionSong cs ON s.Id = cs.SongId
    JOIN Collections c ON c.Id = cs.CollectionId
    WHERE c.Name = 'Atmungsaktiv'
    ORDER BY f.Path
`, [], (err, rows) => {
    if (err) {
        console.error(err.message);
        return;
    }
    console.log("\nFiles in Atmungsaktiv collection:");
    rows.forEach(row => {
        console.log(row.Path);
    });
});


// find songs with similar names?

// mp3 too?