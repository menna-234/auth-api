// Creates / upgrades the whole Athar database (ERD) and seeds the initial data.
// Safe to run more than once:  npm run init-db
require("dotenv").config({ path: require("path").join(__dirname, "..", ".env") });
const { poolPromise, sql } = require("../db");
const seed = require("./seed-data");

// Each entry runs as its own batch. Tables are only created if missing.
const schema = [
    // ---------- Museum content ----------
    `IF OBJECT_ID('dbo.Museums','U') IS NULL
     CREATE TABLE dbo.Museums (
        Id            INT IDENTITY(1,1) PRIMARY KEY,
        Name          NVARCHAR(200)  NOT NULL,
        Description   NVARCHAR(MAX)  NULL,
        Address       NVARCHAR(300)  NULL,
        City          NVARCHAR(100)  NULL,
        Category      NVARCHAR(100)  NULL,
        Latitude      DECIMAL(9,6)   NULL,
        Longitude     DECIMAL(9,6)   NULL,
        OpeningHours  NVARCHAR(50)   NULL,
        IsFeatured    BIT            NOT NULL DEFAULT 0,
        IsActive      BIT            NOT NULL DEFAULT 1,
        CreatedAt     DATETIME2      NOT NULL DEFAULT SYSUTCDATETIME()
     )`,

    `IF OBJECT_ID('dbo.MuseumImages','U') IS NULL
     CREATE TABLE dbo.MuseumImages (
        Id         INT IDENTITY(1,1) PRIMARY KEY,
        MuseumId   INT            NOT NULL REFERENCES dbo.Museums(Id) ON DELETE CASCADE,
        ImageUrl   NVARCHAR(500)  NOT NULL,
        SortOrder  INT            NOT NULL DEFAULT 0
     )`,

    `IF OBJECT_ID('dbo.Artifacts','U') IS NULL
     CREATE TABLE dbo.Artifacts (
        Id             INT IDENTITY(1,1) PRIMARY KEY,
        MuseumId       INT            NOT NULL REFERENCES dbo.Museums(Id),
        NameAr         NVARCHAR(200)  NOT NULL,
        NameEn         NVARCHAR(200)  NOT NULL,
        DescriptionAr  NVARCHAR(MAX)  NULL,
        DescriptionEn  NVARCHAR(MAX)  NULL,
        Period         NVARCHAR(100)  NULL,
        Category       NVARCHAR(100)  NULL,
        ImageUrl       NVARCHAR(500)  NULL,
        AudioUrl       NVARCHAR(500)  NULL,
        QrCode         NVARCHAR(64)   NOT NULL UNIQUE
     )`,

    `IF OBJECT_ID('dbo.ArtifactImages','U') IS NULL
     CREATE TABLE dbo.ArtifactImages (
        Id          INT IDENTITY(1,1) PRIMARY KEY,
        ArtifactId  INT            NOT NULL REFERENCES dbo.Artifacts(Id) ON DELETE CASCADE,
        ImageUrl    NVARCHAR(500)  NOT NULL,
        SortOrder   INT            NOT NULL DEFAULT 0
     )`,

    `IF OBJECT_ID('dbo.TourRoutes','U') IS NULL
     CREATE TABLE dbo.TourRoutes (
        Id        INT IDENTITY(1,1) PRIMARY KEY,
        MuseumId  INT            NOT NULL REFERENCES dbo.Museums(Id),
        Name      NVARCHAR(200)  NOT NULL
     )`,

    `IF OBJECT_ID('dbo.RouteStops','U') IS NULL
     CREATE TABLE dbo.RouteStops (
        Id           INT IDENTITY(1,1) PRIMARY KEY,
        RouteId      INT            NOT NULL REFERENCES dbo.TourRoutes(Id),
        ArtifactId   INT            NULL REFERENCES dbo.Artifacts(Id),
        StopOrder    INT            NOT NULL,
        Title        NVARCHAR(200)  NULL,
        Description  NVARCHAR(MAX)  NULL,
        X            FLOAT          NULL,
        Y            FLOAT          NULL
     )`,

    // ---------- Users (existing table: add the new ERD columns) ----------
    `IF COL_LENGTH('dbo.Users','Phone') IS NULL
        ALTER TABLE dbo.Users ADD Phone NVARCHAR(30) NULL`,
    `IF COL_LENGTH('dbo.Users','Role') IS NULL
        ALTER TABLE dbo.Users ADD Role NVARCHAR(20) NOT NULL
            CONSTRAINT DF_Users_Role DEFAULT 'user'`,
    `IF COL_LENGTH('dbo.Users','MuseumId') IS NULL
        ALTER TABLE dbo.Users ADD MuseumId INT NULL
            CONSTRAINT FK_Users_Museums REFERENCES dbo.Museums(Id)`,
    `IF COL_LENGTH('dbo.Users','AuthProvider') IS NULL
        ALTER TABLE dbo.Users ADD AuthProvider NVARCHAR(20) NOT NULL
            CONSTRAINT DF_Users_AuthProvider DEFAULT 'local'`,
    `IF COL_LENGTH('dbo.Users','GoogleId') IS NULL
        ALTER TABLE dbo.Users ADD GoogleId NVARCHAR(100) NULL`,
    `IF COL_LENGTH('dbo.Users','AvatarUrl') IS NULL
        ALTER TABLE dbo.Users ADD AvatarUrl NVARCHAR(500) NULL`,

    `IF OBJECT_ID('dbo.OtpCodes','U') IS NULL
     CREATE TABLE dbo.OtpCodes (
        Id         INT IDENTITY(1,1) PRIMARY KEY,
        UserId     INT            NOT NULL REFERENCES dbo.Users(Id),
        CodeHash   NVARCHAR(255)  NOT NULL,
        ExpiresAt  DATETIME2      NOT NULL,
        Used       BIT            NOT NULL DEFAULT 0
     )`,
    `IF COL_LENGTH('dbo.OtpCodes','Attempts') IS NULL
        ALTER TABLE dbo.OtpCodes ADD Attempts INT NOT NULL CONSTRAINT DF_OtpCodes_Attempts DEFAULT 0`,
    `IF COL_LENGTH('dbo.OtpCodes','CreatedAt') IS NULL
        ALTER TABLE dbo.OtpCodes ADD CreatedAt DATETIME2 NOT NULL CONSTRAINT DF_OtpCodes_CreatedAt DEFAULT SYSUTCDATETIME()`,

    // One-time token given after a correct OTP; lets the user set a new password once
    `IF OBJECT_ID('dbo.PasswordResets','U') IS NULL
     CREATE TABLE dbo.PasswordResets (
        Id         INT IDENTITY(1,1) PRIMARY KEY,
        UserId     INT            NOT NULL REFERENCES dbo.Users(Id),
        TokenHash  CHAR(64)       NOT NULL,
        ExpiresAt  DATETIME2      NOT NULL
     )`,

    // ---------- Dashboard access: owner | moderator | user ----------
    `IF COL_LENGTH('dbo.Users','Active') IS NULL
        ALTER TABLE dbo.Users ADD Active BIT NOT NULL CONSTRAINT DF_Users_Active DEFAULT 1`,
    // JSON array of dashboard pages, e.g. ["dashboard","bookings"]
    `IF COL_LENGTH('dbo.Users','Permissions') IS NULL
        ALTER TABLE dbo.Users ADD Permissions NVARCHAR(400) NULL`,
    `IF COL_LENGTH('dbo.Users','LastLogin') IS NULL
        ALTER TABLE dbo.Users ADD LastLogin DATETIME2 NULL`,
    // 1 = a normal user the owner turned into a moderator (removing them only takes the access back)
    `IF COL_LENGTH('dbo.Users','PromotedFromUser') IS NULL
        ALTER TABLE dbo.Users ADD PromotedFromUser BIT NOT NULL CONSTRAINT DF_Users_PromotedFromUser DEFAULT 0`,
    // Normal app/web accounts are now called "user" (was "visitor")
    `IF EXISTS (SELECT 1 FROM sys.default_constraints WHERE name = 'DF_Users_Role' AND definition LIKE '%visitor%')
     BEGIN
        ALTER TABLE dbo.Users DROP CONSTRAINT DF_Users_Role;
        ALTER TABLE dbo.Users ADD CONSTRAINT DF_Users_Role DEFAULT 'user' FOR Role;
     END`,
    `UPDATE dbo.Users SET Role = 'user' WHERE Role = 'visitor'`,

    `IF OBJECT_ID('dbo.Notifications','U') IS NULL
     CREATE TABLE dbo.Notifications (
        Id         INT IDENTITY(1,1) PRIMARY KEY,
        UserId     INT            NOT NULL REFERENCES dbo.Users(Id),
        Title      NVARCHAR(200)  NOT NULL,
        Body       NVARCHAR(1000) NULL,
        IsRead     BIT            NOT NULL DEFAULT 0,
        CreatedAt  DATETIME2      NOT NULL DEFAULT SYSUTCDATETIME()
     )`,

    // ---------- Robots & booking operations ----------
    `IF OBJECT_ID('dbo.Robots','U') IS NULL
     CREATE TABLE dbo.Robots (
        Id            INT IDENTITY(1,1) PRIMARY KEY,
        MuseumId      INT            NOT NULL REFERENCES dbo.Museums(Id),
        Name          NVARCHAR(100)  NOT NULL,
        SerialNumber  NVARCHAR(100)  NOT NULL UNIQUE,
        Status        NVARCHAR(20)   NOT NULL DEFAULT 'available', -- available | busy | charging | maintenance | offline
        BatteryLevel  INT            NULL,
        Voltage       DECIMAL(6,2)   NULL,
        [Current]     DECIMAL(6,2)   NULL,
        IsCharging    BIT            NOT NULL DEFAULT 0,
        CurrentX      FLOAT          NULL,
        CurrentY      FLOAT          NULL,
        LastSeenAt    DATETIME2      NULL
     )`,

    `IF OBJECT_ID('dbo.TicketTypes','U') IS NULL
     CREATE TABLE dbo.TicketTypes (
        Id             INT IDENTITY(1,1) PRIMARY KEY,
        MuseumId       INT            NOT NULL REFERENCES dbo.Museums(Id),
        Name           NVARCHAR(100)  NOT NULL,
        Price          DECIMAL(10,2)  NOT NULL,
        IncludesRobot  BIT            NOT NULL DEFAULT 0,
        IsActive       BIT            NOT NULL DEFAULT 1
     )`,

    // Ticket type = tour type x nationality x student
    `IF COL_LENGTH('dbo.TicketTypes','TourType') IS NULL
        ALTER TABLE dbo.TicketTypes ADD TourType NVARCHAR(20) NULL -- regular | self_guided | robot
    `,
    `IF COL_LENGTH('dbo.TicketTypes','Nationality') IS NULL
        ALTER TABLE dbo.TicketTypes ADD Nationality NVARCHAR(20) NULL -- egyptian | foreigner
    `,
    `IF COL_LENGTH('dbo.TicketTypes','IsStudent') IS NULL
        ALTER TABLE dbo.TicketTypes ADD IsStudent BIT NOT NULL
            CONSTRAINT DF_TicketTypes_IsStudent DEFAULT 0`,

    // RobotId NULL  -> walk-in slot (regular + self-guided)
    // RobotId set   -> robot tour slot (Capacity = max people with that robot)
    `IF OBJECT_ID('dbo.TourSlots','U') IS NULL
     CREATE TABLE dbo.TourSlots (
        Id         INT IDENTITY(1,1) PRIMARY KEY,
        MuseumId   INT            NOT NULL REFERENCES dbo.Museums(Id),
        RobotId    INT            NULL REFERENCES dbo.Robots(Id),
        StartTime  TIME(0)        NOT NULL,
        EndTime    TIME(0)        NOT NULL,
        Price      DECIMAL(10,2)  NOT NULL DEFAULT 0,
        Capacity   INT            NOT NULL,
        IsActive   BIT            NOT NULL DEFAULT 1
     )`,

    // Old Bookings table from the first version (has BookingCode) -> replace it, only if empty
    `IF COL_LENGTH('dbo.Bookings','BookingCode') IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM dbo.Bookings)
        DROP TABLE dbo.Bookings`,

    `IF OBJECT_ID('dbo.Bookings','U') IS NULL
     CREATE TABLE dbo.Bookings (
        Id             INT IDENTITY(1,1) PRIMARY KEY,
        UserId         INT            NOT NULL REFERENCES dbo.Users(Id),
        SlotId         INT            NULL REFERENCES dbo.TourSlots(Id),
        MuseumId       INT            NOT NULL REFERENCES dbo.Museums(Id),
        TicketTypeId   INT            NOT NULL REFERENCES dbo.TicketTypes(Id),
        TourType       NVARCHAR(20)   NOT NULL,                       -- regular | self_guided | robot
        TourLanguage   NVARCHAR(10)   NULL,
        QrCode         NVARCHAR(64)   NOT NULL UNIQUE,
        QrStatus       NVARCHAR(20)   NOT NULL DEFAULT 'unused',      -- unused | used | expired
        NumPeople      INT            NOT NULL,
        TotalPrice     DECIMAL(10,2)  NOT NULL,
        BookingStatus  NVARCHAR(20)   NOT NULL DEFAULT 'confirmed',   -- pending | confirmed | completed | cancelled
        VisitDate      DATE           NOT NULL,
        CreatedAt      DATETIME2      NOT NULL DEFAULT SYSUTCDATETIME(),
        CancelledAt    DATETIME2      NULL
     )`,
    `IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_Bookings_UserId')
        CREATE INDEX IX_Bookings_UserId ON dbo.Bookings(UserId)`,
    `IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_Bookings_Slot_Date')
        CREATE INDEX IX_Bookings_Slot_Date ON dbo.Bookings(SlotId, VisitDate)`,

    `IF OBJECT_ID('dbo.Payments','U') IS NULL
     CREATE TABLE dbo.Payments (
        Id              INT IDENTITY(1,1) PRIMARY KEY,
        BookingId       INT            NOT NULL REFERENCES dbo.Bookings(Id),
        Amount          DECIMAL(10,2)  NOT NULL,
        Method          NVARCHAR(30)   NOT NULL,
        TransactionRef  NVARCHAR(100)  NULL,
        Status          NVARCHAR(20)   NOT NULL DEFAULT 'pending',  -- paid | pending | refunded
        PaidAt          DATETIME2      NULL,
        CreatedAt       DATETIME2      NOT NULL DEFAULT SYSUTCDATETIME()
     )`,

    `IF OBJECT_ID('dbo.Tours','U') IS NULL
     CREATE TABLE dbo.Tours (
        Id         INT IDENTITY(1,1) PRIMARY KEY,
        BookingId  INT            NOT NULL REFERENCES dbo.Bookings(Id),
        RobotId    INT            NOT NULL REFERENCES dbo.Robots(Id),
        RouteId    INT            NULL REFERENCES dbo.TourRoutes(Id),
        ScannedAt  DATETIME2      NOT NULL DEFAULT SYSUTCDATETIME(),
        StartedAt  DATETIME2      NULL,
        EndedAt    DATETIME2      NULL,
        Status     NVARCHAR(20)   NOT NULL DEFAULT 'in_progress'   -- in_progress | completed | cancelled
     )`,

    `IF OBJECT_ID('dbo.RobotTracking','U') IS NULL
     CREATE TABLE dbo.RobotTracking (
        Id            INT IDENTITY(1,1) PRIMARY KEY,
        RobotId       INT        NOT NULL REFERENCES dbo.Robots(Id),
        TourId        INT        NULL REFERENCES dbo.Tours(Id),
        X             FLOAT      NULL,
        Y             FLOAT      NULL,
        BatteryLevel  INT        NULL,
        RecordedAt    DATETIME2  NOT NULL DEFAULT SYSUTCDATETIME()
     )`,

    // ---------- Chatbot & scans ----------
    `IF OBJECT_ID('dbo.ArtifactScans','U') IS NULL
     CREATE TABLE dbo.ArtifactScans (
        Id          INT IDENTITY(1,1) PRIMARY KEY,
        ArtifactId  INT           NOT NULL REFERENCES dbo.Artifacts(Id),
        UserId      INT           NULL REFERENCES dbo.Users(Id),
        TourId      INT           NULL REFERENCES dbo.Tours(Id),
        RobotId     INT           NULL REFERENCES dbo.Robots(Id),
        Source      NVARCHAR(10)  NOT NULL,   -- mobile | robot
        ScannedAt   DATETIME2     NOT NULL DEFAULT SYSUTCDATETIME()
     )`,

    `IF OBJECT_ID('dbo.ChatSessions','U') IS NULL
     CREATE TABLE dbo.ChatSessions (
        Id          INT IDENTITY(1,1) PRIMARY KEY,
        UserId      INT        NOT NULL REFERENCES dbo.Users(Id),
        ArtifactId  INT        NULL REFERENCES dbo.Artifacts(Id),
        StartedAt   DATETIME2  NOT NULL DEFAULT SYSUTCDATETIME()
     )`,

    `IF OBJECT_ID('dbo.ChatMessages','U') IS NULL
     CREATE TABLE dbo.ChatMessages (
        Id         INT IDENTITY(1,1) PRIMARY KEY,
        SessionId  INT            NOT NULL REFERENCES dbo.ChatSessions(Id) ON DELETE CASCADE,
        Role       NVARCHAR(10)   NOT NULL,   -- user | bot
        Message    NVARCHAR(MAX)  NOT NULL,
        CreatedAt  DATETIME2      NOT NULL DEFAULT SYSUTCDATETIME()
     )`
];

function addMinutes(time, minutes) {
    const [h, m] = time.split(":").map(Number);
    const total = h * 60 + m + minutes;
    return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

async function insertTicketTypes(requester, museumId, prices) {
    for (const t of seed.buildTicketTypes(prices)) {
        await requester.request()
            .input("MuseumId", sql.Int, museumId)
            .input("Name", sql.NVarChar(100), t.name)
            .input("Price", sql.Decimal(10, 2), t.price)
            .input("IncludesRobot", sql.Bit, t.tourType === "robot")
            .input("TourType", sql.NVarChar(20), t.tourType)
            .input("Nationality", sql.NVarChar(20), t.nationality)
            .input("IsStudent", sql.Bit, t.isStudent)
            .query(`INSERT INTO TicketTypes (MuseumId, Name, Price, IncludesRobot, TourType, Nationality, IsStudent)
                    VALUES (@MuseumId, @Name, @Price, @IncludesRobot, @TourType, @Nationality, @IsStudent)`);
    }
}

// Upgrade from the old ticket types (without TourType/Nationality) to the new 9-per-museum set.
// Old types used by bookings are deactivated instead of deleted.
async function upgradeTicketTypes(pool) {
    const museums = await pool.request().query(`
        SELECT DISTINCT m.Id, m.Name
        FROM Museums m
        WHERE NOT EXISTS (SELECT 1 FROM TicketTypes t WHERE t.MuseumId = m.Id AND t.TourType IS NOT NULL)
    `);
    if (museums.recordset.length === 0) return;

    const transaction = new sql.Transaction(pool);
    await transaction.begin();
    try {
        for (const museum of museums.recordset) {
            const seedMuseum = seed.museums.find(m => m.name === museum.Name);
            if (!seedMuseum) {
                console.warn(`No seed prices for "${museum.Name}" - add its ticket types manually.`);
                continue;
            }
            await transaction.request()
                .input("MuseumId", sql.Int, museum.Id)
                .query(`
                    UPDATE TicketTypes SET IsActive = 0
                    WHERE MuseumId = @MuseumId AND TourType IS NULL
                      AND Id IN (SELECT TicketTypeId FROM Bookings);
                    DELETE FROM TicketTypes
                    WHERE MuseumId = @MuseumId AND TourType IS NULL
                      AND Id NOT IN (SELECT TicketTypeId FROM Bookings);
                `);
            await insertTicketTypes(transaction, museum.Id, seedMuseum.prices);
        }
        await transaction.commit();
        console.log(`Upgraded ticket types for ${museums.recordset.length} museum(s).`);
    } catch (error) {
        await transaction.rollback().catch(() => {});
        throw error;
    }
}

async function seedData(pool) {
    const existing = await pool.request().query("SELECT COUNT(*) AS n FROM Museums");
    if (existing.recordset[0].n > 0) {
        console.log("Museums already exist - skipping seed data.");
        return;
    }

    const transaction = new sql.Transaction(pool);
    await transaction.begin();
    try {
        for (const [index, m] of seed.museums.entries()) {
            const museumResult = await transaction.request()
                .input("Name", sql.NVarChar(200), m.name)
                .input("Description", sql.NVarChar(sql.MAX), m.description)
                .input("Address", sql.NVarChar(300), m.address)
                .input("City", sql.NVarChar(100), m.city)
                .input("Category", sql.NVarChar(100), m.category)
                .input("Latitude", sql.Decimal(9, 6), m.latitude)
                .input("Longitude", sql.Decimal(9, 6), m.longitude)
                .input("OpeningHours", sql.NVarChar(50), m.openingHours)
                .input("IsFeatured", sql.Bit, m.isFeatured)
                .query(`
                    INSERT INTO Museums (Name, Description, Address, City, Category, Latitude, Longitude, OpeningHours, IsFeatured)
                    OUTPUT INSERTED.Id
                    VALUES (@Name, @Description, @Address, @City, @Category, @Latitude, @Longitude, @OpeningHours, @IsFeatured)
                `);
            const museumId = museumResult.recordset[0].Id;

            // 4 images per museum, served from /uploads/museums
            for (let i = 1; i <= 4; i++) {
                await transaction.request()
                    .input("MuseumId", sql.Int, museumId)
                    .input("ImageUrl", sql.NVarChar(500), `/uploads/museums/${m.slug}-${i}.jpg`)
                    .input("SortOrder", sql.Int, i)
                    .query("INSERT INTO MuseumImages (MuseumId, ImageUrl, SortOrder) VALUES (@MuseumId, @ImageUrl, @SortOrder)");
            }

            await insertTicketTypes(transaction, museumId, m.prices);

            const robotResult = await transaction.request()
                .input("MuseumId", sql.Int, museumId)
                .input("Name", sql.NVarChar(100), `Athar Robot ${String(index + 1).padStart(2, "0")}`)
                .input("SerialNumber", sql.NVarChar(100), `ATH-R-${String(index + 1).padStart(3, "0")}`)
                .query(`
                    INSERT INTO Robots (MuseumId, Name, SerialNumber, BatteryLevel)
                    OUTPUT INSERTED.Id
                    VALUES (@MuseumId, @Name, @SerialNumber, 100)
                `);
            const robotId = robotResult.recordset[0].Id;

            for (const time of seed.TIME_SLOTS) {
                const end = addMinutes(time, seed.SLOT_DURATION_MINUTES);
                // self-guided slot
                await transaction.request()
                    .input("MuseumId", sql.Int, museumId)
                    .input("StartTime", sql.VarChar(5), time)
                    .input("EndTime", sql.VarChar(5), end)
                    .input("Capacity", sql.Int, seed.SELF_GUIDED_CAPACITY)
                    .query(`INSERT INTO TourSlots (MuseumId, RobotId, StartTime, EndTime, Capacity)
                            VALUES (@MuseumId, NULL, CAST(@StartTime AS time), CAST(@EndTime AS time), @Capacity)`);
                // robot slot
                await transaction.request()
                    .input("MuseumId", sql.Int, museumId)
                    .input("RobotId", sql.Int, robotId)
                    .input("StartTime", sql.VarChar(5), time)
                    .input("EndTime", sql.VarChar(5), end)
                    .input("Capacity", sql.Int, seed.ROBOT_SLOT_CAPACITY)
                    .query(`INSERT INTO TourSlots (MuseumId, RobotId, StartTime, EndTime, Capacity)
                            VALUES (@MuseumId, @RobotId, CAST(@StartTime AS time), CAST(@EndTime AS time), @Capacity)`);
            }
        }

        await transaction.commit();
        console.log(`Seeded ${seed.museums.length} museums with images, ticket types, robots and time slots.`);
    } catch (error) {
        await transaction.rollback().catch(() => {});
        throw error;
    }
}

(async () => {
    try {
        const pool = await poolPromise;
        for (const statement of schema) {
            await pool.request().query(statement);
        }
        console.log("Database schema is ready.");
        await seedData(pool);
        await upgradeTicketTypes(pool);
        process.exit(0);
    } catch (error) {
        console.error("init-db failed:", error.message);
        process.exit(1);
    }
})();
