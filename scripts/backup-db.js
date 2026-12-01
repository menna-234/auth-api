// Full backup of the database into ./backups (keeps the newest KEEP files, default 14).
//   npm run backup-db
// SQL Server writes the .bak itself, so its service account needs write access to ./backups (one time):
//   icacls backups /grant "NT Service\MSSQL$SQLEXPRESS:(OI)(CI)M"
// Restore one with (in sqlcmd / SSMS, server stopped from using it):
//   RESTORE DATABASE AuthDB FROM DISK = N'C:\...\backups\AuthDB-2026-12-01_2130.bak' WITH REPLACE
require("dotenv").config({ path: require("path").join(__dirname, "..", ".env"), quiet: true });
const fs = require("fs");
const path = require("path");
const { poolPromise } = require("../db");

const KEEP = Number(process.env.BACKUP_KEEP) || 14;
const OUT_DIR = path.join(__dirname, "..", "backups");

(async () => {
    try {
        fs.mkdirSync(OUT_DIR, { recursive: true });
        const pool = await poolPromise;
        const db = (await pool.request().query("SELECT DB_NAME() AS name")).recordset[0].name;

        // Local (Egypt) time in the file name: AuthDB-2026-12-01_2304.bak
        const stamp = new Date().toLocaleString("sv-SE", { timeZone: "Africa/Cairo" }).slice(0, 16).replace(" ", "_").replace(":", "");
        const file = `${db}-${stamp}.bak`;
        const target = path.win32.resolve(OUT_DIR, file).replace(/'/g, "''");

        await pool.request().query(`BACKUP DATABASE [${db}] TO DISK = N'${target}' WITH INIT, CHECKSUM, NAME = N'${db} full backup'`);
        await pool.request().query(`RESTORE VERIFYONLY FROM DISK = N'${target}' WITH CHECKSUM`);

        // Keep only the newest KEEP backups
        const all = fs.readdirSync(OUT_DIR).filter(f => f.startsWith(db + "-") && f.endsWith(".bak")).sort().reverse();
        for (const f of all.slice(KEEP)) fs.rmSync(path.join(OUT_DIR, f), { force: true });

        const mb = (fs.statSync(path.join(OUT_DIR, file)).size / 1048576).toFixed(1);
        console.log(`Backup OK: backups/${file} (${mb} MB, verified). ${Math.min(all.length, KEEP)} backup(s) kept.`);
        process.exit(0);
    } catch (error) {
        console.error("Backup FAILED:", error.message);
        process.exit(1);
    }
})();
