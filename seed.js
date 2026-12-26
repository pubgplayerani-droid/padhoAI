const fs = require("fs");
const path = require("path");
const db = require("./db");

const starter = [
  ["Topologies and numericals", [[1, 7]]],
  ["OSI, TCP/IP, TCP vs UDP", [[11, 18]]],
  ["Network types, protocols and basics", [[8, 10], [19, 21]]],
  ["DNS, WWW, HTTP, FTP", [[22, 26]]],
  ["Signals, bit and baud rate, Nyquist, duplex", [[27, 33]]],
  ["Line coding, PCM, modulation, multiplexing", [[34, 39]]],
  ["Transmission media, modem, ISDN, switching", [[39, 48]]],
  ["Error detection, correction, Hamming code", [[49, 52]]],
  ["Framing, stuffing, flow control, ARQ", [[52, 59]]],
  ["CSMA/CD, ALOHA, Ethernet, 802.11", [[60, 65]]],
  ["Hub, switch, router, bridge, gateway", [[66, 69]]],
  ["Routing, IP addressing, firewall", [[70, 79]]],
  ["Transport layer and extra questions", [[80, 90]]],
  ["Timed self-test on priority topics", []],
  ["Gap: ASK and FSK (page 38)", []],
  ["Gap: Hamming code in detail (page 49)", []],
  ["Gap: Dijkstra's algorithm (page 70)", []]
];

function getInitialTopics() {
  const legacyFile = path.join(__dirname, "db.json");
  if (!fs.existsSync(legacyFile)) {
    return starter.map(([title, pages]) => ({ title, pages, done: false, doneAt: null }));
  }

  const legacyTasks = JSON.parse(fs.readFileSync(legacyFile, "utf8"));
  if (!Array.isArray(legacyTasks) || legacyTasks.some(task =>
    typeof task.title !== "string" ||
    !Array.isArray(task.pages) ||
    typeof task.done !== "boolean"
  )) {
    throw new Error("Existing db.json has invalid task data; it was not imported.");
  }
  return legacyTasks.map(task => ({
    title: task.title,
    pages: task.pages,
    done: task.done,
    doneAt: task.doneAt || null
  }));
}

async function ensureNetworking(ownerId) {
  if (await db.findSubjectByName("Networking", ownerId)) return false;

  const topics = getInitialTopics();
  try {
    await db.addSubject("Networking", 90, ownerId, topics);
    console.log(`Added Networking with ${topics.length} topics.`);
    return true;
  } catch (error) {
    if (error.code === 11000 && await db.findSubjectByName("Networking", ownerId)) return false;
    throw error;
  }
}

async function seed() {
  await db.connect(process.env.DB_STRING || process.env.MONGODB_URI, process.env.MONGODB_DB || "study_tracker");
  try {
    const bootstrap = await db.ensureBootstrapUser(process.env.APP_USERNAME || "admin", process.env.APP_PASSWORD);
    await db.migrateLegacySubjects(bootstrap.user._id);
    if (!await ensureNetworking(bootstrap.user._id)) console.log("Networking already exists in MongoDB; leaving it unchanged.");
  } finally {
    await db.close();
  }
}

if (require.main === module) {
  seed().catch(error => {
    console.error(`Could not seed MongoDB: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = { ensureNetworking };