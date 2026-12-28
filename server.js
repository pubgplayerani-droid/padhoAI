const express = require("express");
const path = require("path");
const crypto = require("crypto");
const db = require("./db");
const auth = require("./auth");
const { ensureNetworking } = require("./seed");
const uploadRoutes = require("./upload");

const app = express();
const PORT = process.env.PORT || 3000;
const SESSION_AGE = 7 * 24 * 60 * 60 * 1000;
let dummyPasswordHash;
const dateFormatter = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  dateStyle: "medium",
  timeStyle: "short"
});

app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "views"));
app.use(express.static(path.join(__dirname, "public")));
app.use("/upload/save", express.urlencoded({ extended: true, limit: "64kb" }));
app.use(express.urlencoded({ extended: false, limit: "8kb" }));

function getToken(req) {
  const cookie = req.headers.cookie || "";
  const match = /(?:^|;\s*)sid=([a-f0-9]{64})(?:;|$)/.exec(cookie);
  return match ? match[1] : "";
}

function decorateSubject(subject) {
  const stats = db.getStats(subject);
  return {
    ...subject,
    id: subject._id.toString(),
    stats,
    coveredPageSet: new Set(stats.coveredPages),
    topics: subject.topics.map(topic => ({
      ...topic,
      id: topic._id.toString(),
      completionDate: topic.doneAt ? dateFormatter.format(new Date(topic.doneAt)) : null
    }))
  };
}

async function renderHome(res, ownerId, error = "", status = 200) {
  const subjects = (await db.listSubjects(ownerId)).map(decorateSubject);
  return res.status(status).render("index", { subjects, error });
}

async function renderSubject(res, id, ownerId, error = "", status = 200) {
  const subject = await db.getSubject(id, ownerId);
  if (!subject) return res.sendStatus(404);
  return res.status(status).render("subject", {
    subject: decorateSubject(subject),
    error
  });
}

function parsePageRanges(value, totalPages) {
  const text = String(value || "").trim();
  if (!text) return [];
  return text.split(",").map(part => {
    const match = /^\s*(\d+)\s*(?:-\s*(\d+)\s*)?$/.exec(part);
    if (!match) throw new Error("Enter pages as numbers or ranges, e.g. 1-5, 8.");
    const start = Number(match[1]);
    const end = match[2] ? Number(match[2]) : start;
    if (start < 1 || end < start || (totalPages && end > totalPages)) {
      throw new Error(`Page ranges must be between 1 and ${totalPages}.`);
    }
    return [start, end];
  });
}

function startSession(res, user, req) {
  const token = crypto.randomBytes(32).toString("hex");
  return db.createSession(user, auth.hashSessionToken(token), new Date(Date.now() + SESSION_AGE))
    .then(() => {
      res.cookie("sid", token, {
        httpOnly: true,
        sameSite: "strict",
        secure: req.secure,
        path: "/",
        maxAge: SESSION_AGE
      });
    });
}

app.get("/login", (req, res) => res.render("login", { error: "", mode: "login" }));
app.get("/signup", (req, res) => res.render("login", { error: "", mode: "signup" }));

app.post("/login", async (req, res) => {
  const username = String(req.body?.username || "").trim();
  const password = String(req.body?.password || "");
  const user = username.length <= 120 ? await db.findUserByUsername(username) : null;
  const passwordValid = await auth.verifyPassword(password, user ? user.passwordHash : dummyPasswordHash);
  if (!user || !passwordValid) {
    return res.status(401).render("login", { error: "Wrong username or password", mode: "login" });
  }

  await startSession(res, user, req);
  res.redirect("/");
});

app.post("/signup", async (req, res) => {
  const username = String(req.body?.username || "").trim();
  const password = String(req.body?.password || "");
  const confirmPassword = String(req.body?.confirmPassword || "");
  if (!/^[a-zA-Z0-9._-]{3,30}$/.test(username)) {
    return res.status(400).render("login", {
      error: "Use 3-30 letters, numbers, dots, underscores or hyphens for your username.",
      mode: "signup"
    });
  }
  if (password.length < 8 || password.length > 128) {
    return res.status(400).render("login", { error: "Password must be 8-128 characters.", mode: "signup" });
  }
  if (password !== confirmPassword) {
    return res.status(400).render("login", { error: "The passwords do not match.", mode: "signup" });
  }

  try {
    const user = await db.createUser(username, await auth.hashPassword(password));
    await startSession(res, user, req);
    return res.redirect("/");
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).render("login", { error: "That username is already taken.", mode: "signup" });
    }
    throw error;
  }
});

app.use(async (req, res, next) => {
  const token = getToken(req);
  const session = token ? await db.findSession(auth.hashSessionToken(token)) : null;
  if (session) {
    req.user = { id: session.userId.toString(), username: session.username };
    return next();
  }
  if (token) {
    res.clearCookie("sid", { httpOnly: true, sameSite: "strict", path: "/" });
  }
  return res.redirect("/login");
});

app.post("/logout", async (req, res) => {
  const token = getToken(req);
  if (token) await db.deleteSession(auth.hashSessionToken(token));
  res.clearCookie("sid", { httpOnly: true, sameSite: "strict", path: "/" });
  res.redirect("/login");
});

app.get("/", async (req, res) => renderHome(res, req.user.id));
app.use(uploadRoutes({ renderHome, parsePageRanges }));

app.post("/subjects", async (req, res) => {
  const name = String(req.body?.name || "").trim();
  const pageText = String(req.body?.totalPages || "").trim();
  const totalPages = pageText ? Number(pageText) : null;
  if (!name || name.length > 120 || (totalPages !== null && (!Number.isSafeInteger(totalPages) || totalPages < 1 || totalPages > 10000))) {
    return renderHome(res, req.user.id, "Enter a subject name and, optionally, a page count from 1 to 10,000.", 400);
  }

  try {
    const subject = await db.addSubject(name, totalPages, req.user.id);
    return res.redirect(`/subjects/${subject._id}`);
  } catch (error) {
    if (error.code === 11000) return renderHome(res, req.user.id, "A subject with that name already exists.", 409);
    throw error;
  }
});

app.get("/subjects/:id", async (req, res) => renderSubject(res, req.params.id, req.user.id));

app.post("/subjects/:id/delete", async (req, res) => {
  if (!await db.deleteSubject(req.params.id, req.user.id)) return res.sendStatus(404);
  res.redirect("/");
});

app.post("/subjects/:id/topics", async (req, res) => {
  const title = String(req.body?.title || "").trim();
  if (!title || title.length > 120) {
    return renderSubject(res, req.params.id, req.user.id, "Enter a topic title up to 120 characters.", 400);
  }

  const subject = await db.getSubject(req.params.id, req.user.id);
  if (!subject) return res.sendStatus(404);

  let pages;
  try {
    pages = parsePageRanges(req.body?.pages, subject.totalPages);
  } catch (error) {
    return renderSubject(res, req.params.id, req.user.id, error.message, 400);
  }

  if (!await db.addTopic(req.params.id, req.user.id, title, pages)) return res.sendStatus(404);
  res.redirect(`/subjects/${req.params.id}`);
});

app.post("/subjects/:id/topics/:topicId/toggle", async (req, res) => {
  if (!await db.toggleTopic(req.params.id, req.user.id, req.params.topicId)) return res.sendStatus(404);
  res.redirect(`/subjects/${req.params.id}`);
});

app.post("/subjects/:id/topics/:topicId/delete", async (req, res) => {
  if (!await db.deleteTopic(req.params.id, req.user.id, req.params.topicId)) return res.sendStatus(404);
  res.redirect(`/subjects/${req.params.id}`);
});

app.get("/tracker", (req, res) => res.redirect("/"));
app.use((req, res) => res.sendStatus(404));
app.use((error, req, res, next) => {
  console.error(error.message || error);
  if (res.headersSent) return next(error);
  res.status(500).send("An unexpected server error occurred.");
});

async function start() {
  await db.connect(process.env.DB_STRING || process.env.MONGODB_URI, process.env.MONGODB_DB || "study_tracker");
  const username = process.env.APP_USERNAME || "admin";
  const bootstrap = await db.ensureBootstrapUser(username, process.env.APP_PASSWORD);
  if (bootstrap.created) console.log(`Created initial login for ${bootstrap.user.username}.`);
  await db.migrateLegacySubjects(bootstrap.user._id);
  await ensureNetworking(bootstrap.user._id);
  dummyPasswordHash = await auth.hashPassword(crypto.randomBytes(32).toString("hex"));
  app.listen(PORT, () => console.log(`Running on http://localhost:${PORT}`));
}

start().catch(error => {
  console.error(`Could not start study tracker: ${error.message}`);
  process.exitCode = 1;
});