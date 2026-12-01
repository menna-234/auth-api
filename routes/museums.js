const express = require("express");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { poolPromise, sql } = require("../db");
const authenticateToken = require("../middleware/authmiddleware");
const { requirePermission } = require("../middleware/requireRole");
const { publicUrl } = require("../utils/urls");

const UPLOAD_DIR = path.join(__dirname, "..", "uploads", "museums");
const IMAGE_TYPES = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

// ---------- helpers ----------

// Loads museums (optionally filtered) together with their images and lowest ticket price
// type: "museum" | "landmark" | undefined (both)
async function loadMuseums({ id, city, category, search, featuredOnly, type } = {}) {
    const pool = await poolPromise;
    const request = pool.request();
    const where = ["m.IsActive = 1"];

    if (type) {
        request.input("Type", sql.NVarChar(20), type);
        where.push("m.Type = @Type");
    }
    if (id !== undefined) {
        request.input("Id", sql.Int, id);
        where.push("m.Id = @Id");
    }
    if (city) {
        request.input("City", sql.NVarChar(100), city);
        where.push("m.City = @City");
    }
    if (category) {
        request.input("Category", sql.NVarChar(100), category);
        where.push("m.Category = @Category");
    }
    if (search) {
        request.input("Search", sql.NVarChar(200), `%${search}%`);
        where.push("(m.Name LIKE @Search OR m.Description LIKE @Search OR m.Address LIKE @Search OR m.City LIKE @Search)");
    }
    if (featuredOnly) {
        where.push("m.IsFeatured = 1");
    }

    const museumsResult = await request.query(`
        SELECT m.Id, m.Type, m.Name, m.Description, m.Address, m.City, m.Category,
               m.Latitude, m.Longitude, m.OpeningHours, m.IsFeatured,
               (SELECT MIN(Price) FROM TicketTypes WHERE MuseumId = m.Id AND IsActive = 1) AS StartingPrice
        FROM Museums m
        WHERE ${where.join(" AND ")}
        ORDER BY m.Id
    `);

    const museums = museumsResult.recordset;
    if (museums.length === 0) return [];

    const imagesResult = await pool.request().query(`
        SELECT Id, MuseumId, ImageUrl, SortOrder
        FROM MuseumImages
        WHERE MuseumId IN (${museums.map(m => Number(m.Id)).join(",")})
        ORDER BY MuseumId, SortOrder, Id
    `);

    const imagesByMuseum = {};
    for (const img of imagesResult.recordset) {
        (imagesByMuseum[img.MuseumId] ||= []).push(img);
    }

    return museums.map(m => ({ ...m, Images: imagesByMuseum[m.Id] || [] }));
}

function formatMuseum(req, m) {
    return {
        id: m.Id,
        type: m.Type, // museum | landmark
        name: m.Name,
        description: m.Description,
        address: m.Address,
        city: m.City,
        category: m.Category,
        latitude: m.Latitude !== null ? Number(m.Latitude) : null,
        longitude: m.Longitude !== null ? Number(m.Longitude) : null,
        openingHours: m.OpeningHours,
        isFeatured: Boolean(m.IsFeatured),
        startingPrice: m.StartingPrice !== null ? Number(m.StartingPrice) : null,
        currency: "EGP",
        images: m.Images.map(img => publicUrl(req, img.ImageUrl))
    };
}

// Short version for cards / lists
function formatMuseumCard(req, m) {
    return {
        id: m.Id,
        type: m.Type,
        name: m.Name,
        city: m.City,
        category: m.Category,
        image: m.Images.length ? publicUrl(req, m.Images[0].ImageUrl) : null,
        startingPrice: m.StartingPrice !== null ? Number(m.StartingPrice) : null,
        currency: "EGP"
    };
}

// Staff can only manage their own museum; admins can manage any museum
function canManageMuseum(user, museumId) {
    // Owner: every museum. Moderator (with the "museums" page): every museum, unless tied to one museum.
    if (user.role === "owner") return true;
    if (user.role !== "moderator") return false;
    return !user.museumId || Number(user.museumId) === Number(museumId);
}

// Builds the router for one place type:
//   /api/museums   -> makeRouter("museum")   (response key "museums")
//   /api/landmarks -> makeRouter("landmark") (response key "landmarks")
// Landmarks work exactly like museums: images, ticket types, availability and booking (send the landmark id as museumId).
function makeRouter(type) {
const router = express.Router();
const LABEL = type === "landmark" ? "Landmark" : "Museum";
const LIST_KEY = type === "landmark" ? "landmarks" : "museums";

// ---------- public routes ----------

// GET /  -> all places of this type
// Optional filters: ?city=Cairo  ?category=Pharaonic  ?search=egyptian
router.get("/", async (req, res) => {
    try {
        const { city, category, search } = req.query;
        const museums = await loadMuseums({ city, category, search, type });
        res.json({ count: museums.length, [LIST_KEY]: museums.map(m => formatMuseum(req, m)) });
    } catch (error) {
        console.error("List museums error:", error.message);
        res.status(500).json({ message: "Internal server error" });
    }
});

// GET /api/museums/:id  -> one museum with images (with ids) and ticket types
router.get("/:id", async (req, res) => {
    try {
        const id = Number(req.params.id);
        if (!Number.isInteger(id)) {
            return res.status(400).json({ message: `Invalid ${type} id` });
        }

        const [museum] = await loadMuseums({ id, type });
        if (!museum) {
            return res.status(404).json({ message: `${LABEL} not found` });
        }

        const pool = await poolPromise;
        const ticketTypes = await pool.request()
            .input("MuseumId", sql.Int, id)
            .query(`
                SELECT Id, Name, Price, ChildPrice, StudentPrice, TourType, Nationality, IsStudent
                FROM TicketTypes
                WHERE MuseumId = @MuseumId AND IsActive = 1
                ORDER BY CASE TourType WHEN 'regular' THEN 1 WHEN 'self_guided' THEN 2 ELSE 3 END,
                         Nationality, IsStudent
            `);

        const tourTypes = ["regular", "self_guided", "robot"].filter(tt => ticketTypes.recordset.some(t => t.TourType === tt));
        res.json({
            ...formatMuseum(req, museum),
            // tour types that can be booked here (landmarks: no robot)
            tourTypes,
            imageList: museum.Images.map(img => ({
                id: img.Id,
                url: publicUrl(req, img.ImageUrl),
                sortOrder: img.SortOrder
            })),
            ticketTypes: ticketTypes.recordset.map(t => ({
                id: t.Id,
                name: t.Name,
                price: Number(t.Price), // adult
                childPrice: t.ChildPrice == null ? null : Number(t.ChildPrice),
                studentPrice: t.StudentPrice == null ? null : Number(t.StudentPrice),
                tourType: t.TourType,
                nationality: t.Nationality,
                isStudent: Boolean(t.IsStudent)
            }))
        });
    } catch (error) {
        console.error("Get museum error:", error.message);
        res.status(500).json({ message: "Internal server error" });
    }
});

// ---------- admin / staff routes ----------

// POST /api/museums/:id/images
// Two ways to add an image:
//  1) Send the image file itself as the request body with Content-Type image/jpeg | image/png | image/webp
//  2) Send JSON { "imageUrl": "https://..." } to link an image hosted somewhere else
router.post(
    "/:id/images",
    authenticateToken,
    requirePermission("museums"),
    express.raw({ type: Object.keys(IMAGE_TYPES), limit: "10mb" }),
    async (req, res) => {
        try {
            const museumId = Number(req.params.id);
            if (!Number.isInteger(museumId)) {
                return res.status(400).json({ message: "Invalid museum id" });
            }
            if (!canManageMuseum(req.user, museumId)) {
                return res.status(403).json({ message: "You can only manage your own museum" });
            }

            const pool = await poolPromise;
            const exists = await pool.request()
                .input("Id", sql.Int, museumId)
                .input("Type", sql.NVarChar(20), type)
                .query("SELECT Id FROM Museums WHERE Id = @Id AND Type = @Type");
            if (exists.recordset.length === 0) {
                return res.status(404).json({ message: `${LABEL} not found` });
            }

            let imageUrl;

            if (Buffer.isBuffer(req.body) && req.body.length > 0) {
                const ext = IMAGE_TYPES[req.headers["content-type"].split(";")[0].trim()];
                const fileName = `museum-${museumId}-${Date.now()}-${crypto.randomBytes(3).toString("hex")}.${ext}`;
                fs.mkdirSync(UPLOAD_DIR, { recursive: true });
                fs.writeFileSync(path.join(UPLOAD_DIR, fileName), req.body);
                imageUrl = `/uploads/museums/${fileName}`;
            } else if (req.body && typeof req.body.imageUrl === "string" && /^https?:\/\//i.test(req.body.imageUrl)) {
                imageUrl = req.body.imageUrl;
            } else {
                return res.status(400).json({
                    message: "Send an image file (image/jpeg, image/png, image/webp) or JSON { imageUrl: 'https://...' }"
                });
            }

            const result = await pool.request()
                .input("MuseumId", sql.Int, museumId)
                .input("ImageUrl", sql.NVarChar(500), imageUrl)
                .query(`
                    INSERT INTO MuseumImages (MuseumId, ImageUrl, SortOrder)
                    OUTPUT INSERTED.Id, INSERTED.SortOrder
                    VALUES (@MuseumId, @ImageUrl,
                            (SELECT ISNULL(MAX(SortOrder), 0) + 1 FROM MuseumImages WHERE MuseumId = @MuseumId))
                `);

            res.status(201).json({
                message: "Image added successfully",
                image: {
                    id: result.recordset[0].Id,
                    url: publicUrl(req, imageUrl),
                    sortOrder: result.recordset[0].SortOrder
                }
            });
        } catch (error) {
            console.error("Add museum image error:", error.message);
            res.status(500).json({ message: "Internal server error" });
        }
    }
);

// DELETE /api/museums/:id/images/:imageId
router.delete("/:id/images/:imageId", authenticateToken, requirePermission("museums"), async (req, res) => {
    try {
        const museumId = Number(req.params.id);
        const imageId = Number(req.params.imageId);
        if (!Number.isInteger(museumId) || !Number.isInteger(imageId)) {
            return res.status(400).json({ message: "Invalid id" });
        }
        if (!canManageMuseum(req.user, museumId)) {
            return res.status(403).json({ message: "You can only manage your own museum" });
        }

        const pool = await poolPromise;
        const result = await pool.request()
            .input("Id", sql.Int, imageId)
            .input("MuseumId", sql.Int, museumId)
            .query("DELETE FROM MuseumImages OUTPUT DELETED.ImageUrl WHERE Id = @Id AND MuseumId = @MuseumId");

        if (result.recordset.length === 0) {
            return res.status(404).json({ message: "Image not found" });
        }

        // Remove the file too if it was uploaded to this server
        const imageUrl = result.recordset[0].ImageUrl;
        if (/^\/uploads\/(museums|landmarks)\//.test(imageUrl)) {
            const filePath = path.join(UPLOAD_DIR, "..", imageUrl.split("/")[2], path.basename(imageUrl));
            fs.rm(filePath, { force: true }, () => {});
        }

        res.json({ message: "Image deleted successfully" });
    } catch (error) {
        console.error("Delete museum image error:", error.message);
        res.status(500).json({ message: "Internal server error" });
    }
});

return router;
}

module.exports = makeRouter("museum");
module.exports.landmarks = makeRouter("landmark");
module.exports.loadMuseums = loadMuseums;
module.exports.formatMuseumCard = formatMuseumCard;
