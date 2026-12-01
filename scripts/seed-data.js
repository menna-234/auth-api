// Initial data inserted by `npm run init-db` (only when the Museums table is empty).
// Prices are in EGP and are SAMPLE values — change them here or later in the database.
// Coordinates are approximate.
// Images: put the photo files in uploads/museums/ with these names
// (or upload them through POST /api/museums/:id/images).

const TIME_SLOTS = ["09:00", "11:00", "13:00", "14:00", "15:00", "16:00"];
const ROBOT_SLOT_CAPACITY = 5;      // max people per robot tour slot
const SELF_GUIDED_CAPACITY = 100;   // stored on walk-in slots but NOT enforced (regular / self-guided are unlimited)
const SLOT_DURATION_MINUTES = 60;
const STUDENT_DISCOUNT = 0.5;       // Egyptian student price = Egyptian price x 0.5

// Each museum has 9 ticket types: (regular | self_guided | robot) x (Egyptian | Egyptian student | Foreigner)
const TOUR_TYPE_NAMES = { regular: "Regular", self_guided: "Self-Guided", robot: "Robot Tour" };

function buildTicketTypes(prices) {
  const list = [];
  for (const tourType of Object.keys(TOUR_TYPE_NAMES)) {
    const p = prices[tourType];
    const label = TOUR_TYPE_NAMES[tourType];
    list.push({ tourType, nationality: "egyptian", isStudent: false, name: `${label} - Egyptian`, price: p.egyptian });
    list.push({ tourType, nationality: "egyptian", isStudent: true, name: `${label} - Egyptian Student`, price: Math.round(p.egyptian * STUDENT_DISCOUNT) });
    list.push({ tourType, nationality: "foreigner", isStudent: false, name: `${label} - Foreigner`, price: p.foreigner });
  }
  return list;
}

const museums = [
  {
    slug: "gem",
    name: "The Grand Egyptian Museum",
    description: "The largest archaeological museum in the world dedicated to a single civilization, housing thousands of artifacts including the complete Tutankhamun collection.",
    address: "Cairo-Alexandria Desert Road, Giza, Egypt",
    city: "Giza", category: "Pharaonic", latitude: 29.9946, longitude: 31.1193,
    openingHours: "09:00 - 18:00", isFeatured: true,
    prices: {
      regular:     { egyptian: 200, foreigner: 1200 },
      self_guided: { egyptian: 250, foreigner: 1400 },
      robot:       { egyptian: 300, foreigner: 1500 }
    }
  },
  {
    slug: "egyptian-museum",
    name: "Egyptian Museum",
    description: "The oldest archaeological museum in the Middle East, home to more than 120,000 ancient Egyptian artifacts.",
    address: "Tahrir Square, Downtown, Cairo, Egypt",
    city: "Cairo", category: "Pharaonic", latitude: 30.0478, longitude: 31.2336,
    openingHours: "09:00 - 17:00", isFeatured: true,
    prices: {
      regular:     { egyptian: 60, foreigner: 550 },
      self_guided: { egyptian: 110, foreigner: 750 },
      robot:       { egyptian: 160, foreigner: 850 }
    }
  },
  {
    slug: "nmec",
    name: "National Museum of Egyptian Civilization",
    description: "Showcases the history of Egyptian civilization across the ages and hosts the Royal Mummies Hall.",
    address: "Al-Fustat, Old Cairo, Cairo, Egypt",
    city: "Cairo", category: "History", latitude: 30.0081, longitude: 31.2482,
    openingHours: "09:00 - 17:00", isFeatured: true,
    prices: {
      regular:     { egyptian: 60, foreigner: 500 },
      self_guided: { egyptian: 110, foreigner: 700 },
      robot:       { egyptian: 160, foreigner: 800 }
    }
  },
  {
    slug: "luxor-museum",
    name: "Luxor Museum",
    description: "One of the finest museums in Egypt, displaying unique artifacts from ancient Thebes with elegant lighting and presentation.",
    address: "Corniche El Nil Street, Luxor, Egypt",
    city: "Luxor", category: "Pharaonic", latitude: 25.7073, longitude: 32.6440,
    openingHours: "09:00 - 17:00", isFeatured: false,
    prices: {
      regular:     { egyptian: 40, foreigner: 400 },
      self_guided: { egyptian: 90, foreigner: 600 },
      robot:       { egyptian: 140, foreigner: 700 }
    }
  },
  {
    slug: "mummification",
    name: "Mummification Museum",
    description: "On the Nile Corniche in Luxor, dedicated to the ancient Egyptian art of mummification: tools, coffins, mummified animals and funerary boats.",
    address: "Corniche El Nil Street, Luxor, Egypt",
    city: "Luxor", category: "Pharaonic", latitude: 25.7010, longitude: 32.6413,
    openingHours: "09:00 - 17:00", isFeatured: false,
    prices: {
      regular:     { egyptian: 30, foreigner: 300 },
      self_guided: { egyptian: 80, foreigner: 500 },
      robot:       { egyptian: 130, foreigner: 600 }
    }
  },
  {
    slug: "nubian-museum",
    name: "Nubian Museum",
    description: "Celebrates the history and heritage of Nubia and displays artifacts rescued from flooding after the High Dam was built.",
    address: "Corniche El Nil Street, Aswan, Egypt",
    city: "Aswan", category: "Heritage", latitude: 24.0780, longitude: 32.8890,
    openingHours: "09:00 - 17:00", isFeatured: true,
    prices: {
      regular:     { egyptian: 30, foreigner: 300 },
      self_guided: { egyptian: 80, foreigner: 500 },
      robot:       { egyptian: 130, foreigner: 600 }
    }
  },
  {
    slug: "islamic-art",
    name: "Islamic Art Museum",
    description: "Houses a rare collection of Islamic art including manuscripts, ceramics, metalwork and woodwork.",
    address: "Port Said Street, Bab Al-Khalq, Cairo, Egypt",
    city: "Cairo", category: "Islamic", latitude: 30.0444, longitude: 31.2525,
    openingHours: "09:00 - 17:00", isFeatured: false,
    prices: {
      regular:     { egyptian: 30, foreigner: 300 },
      self_guided: { egyptian: 80, foreigner: 500 },
      robot:       { egyptian: 130, foreigner: 600 }
    }
  },
  {
    slug: "coptic-museum",
    name: "Coptic Museum",
    description: "Holds the largest collection of Coptic artifacts in the world, including icons, manuscripts and textiles.",
    address: "Mar Girgis, Old Cairo, Cairo, Egypt",
    city: "Cairo", category: "Coptic", latitude: 30.0061, longitude: 31.2302,
    openingHours: "09:00 - 17:00", isFeatured: false,
    prices: {
      regular:     { egyptian: 30, foreigner: 300 },
      self_guided: { egyptian: 80, foreigner: 500 },
      robot:       { egyptian: 130, foreigner: 600 }
    }
  },
  {
    slug: "alexandria-national",
    name: "Alexandria National Museum",
    description: "Tells the story of Alexandria from the Pharaonic era to modern times inside a historic palace.",
    address: "Fouad Street, Mahatet El Raml, Alexandria, Egypt",
    city: "Alexandria", category: "History", latitude: 31.2008, longitude: 29.9133,
    openingHours: "09:00 - 17:00", isFeatured: false,
    prices: {
      regular:     { egyptian: 30, foreigner: 250 },
      self_guided: { egyptian: 80, foreigner: 450 },
      robot:       { egyptian: 130, foreigner: 550 }
    }
  },
  {
    slug: "graeco-roman",
    name: "Graeco-Roman Museum",
    description: "Founded in 1892, one of Egypt's oldest museums. Its neoclassical halls hold sculptures, mosaics and treasures from Alexandria's Ptolemaic and Roman eras.",
    address: "Al Mathaf Al Romani Street, Alexandria, Egypt",
    city: "Alexandria", category: "Greco-Roman", latitude: 31.1984, longitude: 29.9066,
    openingHours: "09:00 - 17:00", isFeatured: true,
    prices: {
      regular:     { egyptian: 30, foreigner: 300 },
      self_guided: { egyptian: 80, foreigner: 500 },
      robot:       { egyptian: 130, foreigner: 600 }
    }
  }
];

module.exports = {
  museums,
  TIME_SLOTS,
  ROBOT_SLOT_CAPACITY,
  SELF_GUIDED_CAPACITY,
  SLOT_DURATION_MINUTES,
  buildTicketTypes
};
