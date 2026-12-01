// Visitor's country (booking "Contact Details" -> nationality list on the web).
// Only for showing / searching who booked. The ticket PRICE uses the booking's
// nationality category (egyptian | foreigner | expatriate), not this list.
// label = what the web shows ("Kuwait (الكويت)"); dialCode = phone country code ("+965"); "other" stays last.
const COUNTRIES = [
    { code: "EG", name: "Egypt",                nameAr: "مصر", dialCode: "+20" },
    { code: "SA", name: "Saudi Arabia",         nameAr: "السعودية", dialCode: "+966" },
    { code: "AE", name: "United Arab Emirates", nameAr: "الإمارات", dialCode: "+971" },
    { code: "KW", name: "Kuwait",               nameAr: "الكويت", dialCode: "+965" },
    { code: "QA", name: "Qatar",                nameAr: "قطر", dialCode: "+974" },
    { code: "JO", name: "Jordan",               nameAr: "الأردن", dialCode: "+962" },
    { code: "SY", name: "Syria",                nameAr: "سوريا", dialCode: "+963" },
    { code: "IQ", name: "Iraq",                 nameAr: "العراق", dialCode: "+964" },
    { code: "SD", name: "Sudan",                nameAr: "السودان", dialCode: "+249" },
    { code: "LY", name: "Libya",                nameAr: "ليبيا", dialCode: "+218" },
    { code: "TN", name: "Tunisia",              nameAr: "تونس", dialCode: "+216" },
    { code: "DZ", name: "Algeria",              nameAr: "الجزائر", dialCode: "+213" },
    { code: "MA", name: "Morocco",              nameAr: "المغرب", dialCode: "+212" },
    { code: "GB", name: "United Kingdom",       nameAr: "المملكة المتحدة", dialCode: "+44" },
    { code: "US", name: "United States",        nameAr: "الولايات المتحدة", dialCode: "+1" },
    { code: "CA", name: "Canada",               nameAr: "كندا", dialCode: "+1" },
    { code: "DE", name: "Germany",              nameAr: "ألمانيا", dialCode: "+49" },
    { code: "FR", name: "France",               nameAr: "فرنسا", dialCode: "+33" },
    { code: "IT", name: "Italy",                nameAr: "إيطاليا", dialCode: "+39" },
    { code: "ES", name: "Spain",                nameAr: "إسبانيا", dialCode: "+34" },
    { code: "RU", name: "Russia",               nameAr: "روسيا", dialCode: "+7" },
    { code: "CN", name: "China",                nameAr: "الصين", dialCode: "+86" },
    { code: "JP", name: "Japan",                nameAr: "اليابان", dialCode: "+81" },
    { code: "BR", name: "Brazil",               nameAr: "البرازيل", dialCode: "+55" },
    { code: "other", name: "Other",             nameAr: "أخرى", dialCode: null }
].map(c => ({ ...c, label: c.code === "other" ? c.name : `${c.name} (${c.nameAr})` }));

const key = v => String(v ?? "").trim().toLowerCase().replace(/\s+/g, " ");
const LOOKUP = new Map();
for (const c of COUNTRIES) for (const k of [c.code, c.name, c.nameAr, c.label]) LOOKUP.set(key(k), c.name);
// a few extra spellings
for (const [k, v] of Object.entries({ uae: "United Arab Emirates", emirates: "United Arab Emirates", ksa: "Saudi Arabia", saudi: "Saudi Arabia",
    uk: "United Kingdom", england: "United Kingdom", usa: "United States", "united states of america": "United States", america: "United States" })) LOOKUP.set(k, v);

// "Kuwait (الكويت)" / "KW" / "الكويت" / "kuwait" -> "Kuwait". Unknown text is kept (without a trailing "(...)").
function normalizeCountry(value) {
    if (value === undefined || value === null || String(value).trim() === "") return null;
    const raw = String(value).trim().slice(0, 100);
    const stripped = raw.replace(/\s*\([^)]*\)\s*$/, "").trim();
    return LOOKUP.get(key(raw)) || LOOKUP.get(key(stripped)) || stripped || raw;
}

module.exports = { COUNTRIES, normalizeCountry };
