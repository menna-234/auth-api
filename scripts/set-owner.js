// Makes an account the dashboard owner.
//   npm run set-owner -- owner@mail.com                       (existing account)
//   npm run set-owner -- owner@mail.com "Password1!" "Name"   (creates it if it does not exist)
require("dotenv").config({ path: require("path").join(__dirname, "..", ".env") });
const bcrypt = require("bcryptjs");
const { poolPromise, sql } = require("../db");

async function main() {
    const [emailArg, password, name] = process.argv.slice(2);
    const email = String(emailArg || "").trim().toLowerCase();
    if (!email) {
        console.log('Usage: npm run set-owner -- owner@mail.com ["Password1!" "Name"]');
        process.exit(1);
    }

    const pool = await poolPromise;
    const existing = await pool.request().input("Email", sql.NVarChar(255), email)
        .query("SELECT Id FROM Users WHERE Email = @Email");

    if (existing.recordset.length) {
        const r = pool.request().input("Email", sql.NVarChar(255), email);
        let extra = "";
        if (password) {
            r.input("PasswordHash", sql.NVarChar(255), await bcrypt.hash(password, 10));
            extra = ", PasswordHash = @PasswordHash";
        }
        await r.query(`UPDATE Users SET Role = 'owner', Active = 1, Permissions = NULL${extra} WHERE Email = @Email`);
        console.log(`${email} is now the owner.`);
    } else {
        if (!password || password.length < 8) {
            console.log("No account with this email. Pass a password (8+ chars) and a name to create it.");
            process.exit(1);
        }
        await pool.request()
            .input("Name", sql.NVarChar(100), name || "Owner")
            .input("Email", sql.NVarChar(255), email)
            .input("PasswordHash", sql.NVarChar(255), await bcrypt.hash(password, 10))
            .query(`INSERT INTO Users (Name, Email, PasswordHash, Role, Active)
                    VALUES (@Name, @Email, @PasswordHash, 'owner', 1)`);
        console.log(`Owner account created: ${email}`);
    }
    process.exit(0);
}

main().catch(err => { console.error(err.message); process.exit(1); });
