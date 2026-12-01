
const sql = require("mssql/msnodesqlv8");

const config = {
    server: "localhost\\SQLEXPRESS",
    database: "AuthDB",
    driver: "ODBC Driver 18 for SQL Server",
    options: {
        trustedConnection: true,
        trustServerCertificate: true
    },
    // When the PC is low on RAM, SQL Server can take several seconds to answer.
    // Longer timeouts + keeping a few connections open avoid slow new logins on every request.
    connectionTimeout: 30000,
    requestTimeout: 30000,
    pool: { min: 2, max: 10, idleTimeoutMillis: 300000 }
};

// Connects on first use. If the connection fails (e.g. SQL Server still starting after a reboot),
// the next request tries again instead of failing forever until the server is restarted.
let currentPool = null;

function getPool() {
    if (!currentPool) {
        currentPool = new sql.ConnectionPool(config)
            .connect()
            .then(pool => {
                console.log("Connected to SQL Server successfully!");
                // One bad connection is dropped by the pool itself; keep the pool (its other connections still work)
                pool.on("error", err => {
                    console.error("Database pool error:", err.message);
                });
                return pool;
            })
            .catch(err => {
                console.error("Database connection failed:", err.message);
                currentPool = null; // retry on the next request
                throw err;
            });
    }
    return currentPool;
}

// Routes use `await poolPromise` — this keeps that working while reconnecting when needed
const poolPromise = {
    then(resolve, reject) {
        return getPool().then(resolve, reject);
    }
};

getPool().catch(() => {}); // try to connect at startup (errors are logged above)

module.exports = {
    sql,
    poolPromise
};
