const { MongoClient, ObjectId } = require("mongodb");
const auth = require("./auth");

let client;
let subjects;
let users;
let sessions;

async function connect(uri, databaseName = "study_tracker") {
  if (!uri) throw new Error("DB_STRING must be set before the study tracker can start.");
  client = new MongoClient(uri);
  try {
    await client.connect();
    const database = client.db(databaseName);
    subjects = database.collection("subjects");
    users = database.collection("users");
    sessions = database.collection("sessions");
    let indexes = [];
    try {
      indexes = await subjects.indexes();
    } catch (error) {
      if (error.code !== 26 && error.codeName !== "NamespaceNotFound") throw error;
    }
    const oldSubjectNameIndex = indexes.find(index =>
      index.name === "nameKey_1" && Object.keys(index.key).length === 1
    );
    if (oldSubjectNameIndex) await subjects.dropIndex(oldSubjectNameIndex.name);
    await subjects.createIndex({ ownerId: 1, nameKey: 1 }, { unique: true, name: "owner_name_unique" });
    await users.createIndex({ usernameKey: 1 }, { unique: true });
    await sessions.createIndex({ tokenHash: 1 }, { unique: true });
    await sessions.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  } catch (error) {
    await client.close();
    client = null;
    subjects = null;
    users = null;
    sessions = null;
    throw error;
  }
}

function collection() {
  if (!subjects) throw new Error("The MongoDB connection has not been initialized.");
  return subjects;
}

function userCollection() {
  if (!users) throw new Error("The MongoDB connection has not been initialized.");
  return users;
}

function sessionCollection() {
  if (!sessions) throw new Error("The MongoDB connection has not been initialized.");
  return sessions;
}

function objectId(id) {
  return /^[a-f\d]{24}$/i.test(String(id)) ? new ObjectId(String(id)) : null;
}

async function ensureBootstrapUser(username, password) {
  const normalizedUsername = String(username || "admin").trim();
  const existing = await userCollection().findOne({
    usernameKey: normalizedUsername.toLocaleLowerCase("en")
  });
  if (existing) return { user: existing, created: false };
  const firstUser = await userCollection().findOne({});
  if (firstUser) return { user: firstUser, created: false };
  if (!password) throw new Error("Set APP_PASSWORD once to create the first MongoDB user.");
  if (!normalizedUsername || normalizedUsername.length > 120) {
    throw new Error("APP_USERNAME must contain 1 to 120 characters.");
  }
  const user = {
    username: normalizedUsername,
    usernameKey: normalizedUsername.toLocaleLowerCase("en"),
    passwordHash: await auth.hashPassword(password),
    createdAt: new Date()
  };
  const result = await userCollection().insertOne(user);
  return { user: { ...user, _id: result.insertedId }, created: true };
}

async function createUser(username, passwordHash) {
  const user = {
    username,
    usernameKey: username.toLocaleLowerCase("en"),
    passwordHash,
    createdAt: new Date()
  };
  const result = await userCollection().insertOne(user);
  return { ...user, _id: result.insertedId };
}

async function migrateLegacySubjects(ownerId) {
  const _ownerId = objectId(ownerId);
  if (!_ownerId) throw new Error("A valid owner is required to migrate existing subjects.");
  await collection().updateMany(
    { ownerId: { $exists: false } },
    { $set: { ownerId: _ownerId } }
  );
}

async function findUserByUsername(username) {
  return userCollection().findOne({
    usernameKey: String(username).trim().toLocaleLowerCase("en")
  });
}

async function createSession(user, tokenHash, expiresAt) {
  await sessionCollection().insertOne({
    tokenHash,
    userId: user._id,
    username: user.username,
    createdAt: new Date(),
    expiresAt
  });
}

async function findSession(tokenHash) {
  return sessionCollection().findOne({ tokenHash, expiresAt: { $gt: new Date() } });
}

async function deleteSession(tokenHash) {
  if (!tokenHash) return;
  await sessionCollection().deleteOne({ tokenHash });
}

async function listSubjects(ownerId) {
  const _ownerId = objectId(ownerId);
  if (!_ownerId) return [];
  return collection().find({ ownerId: _ownerId }).sort({ createdAt: -1 }).toArray();
}

async function getSubject(id, ownerId) {
  const _id = objectId(id);
  const _ownerId = objectId(ownerId);
  return _id && _ownerId ? collection().findOne({ _id, ownerId: _ownerId }) : null;
}

async function findSubjectByName(name, ownerId) {
  const _ownerId = objectId(ownerId);
  return _ownerId
    ? collection().findOne({ ownerId: _ownerId, nameKey: name.trim().toLocaleLowerCase("en") })
    : null;
}

async function addSubject(name, totalPages, ownerId, topics = []) {
  const _ownerId = objectId(ownerId);
  if (!_ownerId) throw new Error("A valid owner is required to create a subject.");
  const subject = {
    ownerId: _ownerId,
    name,
    nameKey: name.trim().toLocaleLowerCase("en"),
    totalPages,
    topics: topics.map(topic => ({
      _id: new ObjectId(),
      title: topic.title,
      pages: topic.pages,
      done: Boolean(topic.done),
      doneAt: topic.doneAt || null
    })),
    createdAt: new Date()
  };
  const result = await collection().insertOne(subject);
  return { ...subject, _id: result.insertedId };
}

async function addTopic(subjectId, ownerId, title, pages) {
  const _id = objectId(subjectId);
  const _ownerId = objectId(ownerId);
  if (!_id || !_ownerId) return false;
  const result = await collection().updateOne(
    { _id, ownerId: _ownerId },
    {
      $push: {
        topics: {
          _id: new ObjectId(),
          title,
          pages,
          done: false,
          doneAt: null
        }
      }
    }
  );
  return result.matchedCount === 1;
}

async function toggleTopic(subjectId, ownerId, topicId) {
  const _id = objectId(subjectId);
  const _ownerId = objectId(ownerId);
  const _topicId = objectId(topicId);
  if (!_id || !_ownerId || !_topicId) return false;

  const subject = await collection().findOne(
    { _id, ownerId: _ownerId, "topics._id": _topicId },
    { projection: { topics: 1 } }
  );
  const topic = subject && subject.topics.find(item => item._id.equals(_topicId));
  if (!topic) return false;

  const done = !topic.done;
  const result = await collection().updateOne(
    { _id, ownerId: _ownerId, topics: { $elemMatch: { _id: _topicId, done: topic.done } } },
    {
      $set: {
        "topics.$.done": done,
        "topics.$.doneAt": done ? new Date() : null
      }
    }
  );
  return result.modifiedCount === 1;
}

async function deleteTopic(subjectId, ownerId, topicId) {
  const _id = objectId(subjectId);
  const _ownerId = objectId(ownerId);
  const _topicId = objectId(topicId);
  if (!_id || !_ownerId || !_topicId) return false;
  const result = await collection().updateOne(
    { _id, ownerId: _ownerId, "topics._id": _topicId },
    { $pull: { topics: { _id: _topicId } } }
  );
  return result.modifiedCount === 1;
}

async function deleteSubject(subjectId, ownerId) {
  const _id = objectId(subjectId);
  const _ownerId = objectId(ownerId);
  if (!_id || !_ownerId) return false;
  const result = await collection().deleteOne({ _id, ownerId: _ownerId });
  return result.deletedCount === 1;
}

function getStats(subject) {
  const topics = subject.topics || [];
  const completed = topics.filter(topic => topic.done).length;
  const pages = new Set();
  topics.filter(topic => topic.done).forEach(topic => {
    topic.pages.forEach(([start, end]) => {
      for (let page = start; page <= end; page++) pages.add(page);
    });
  });
  const coveredPages = Array.from(pages).sort((a, b) => a - b);
  return {
    completed,
    total: topics.length,
    percentage: topics.length ? Math.round(completed / topics.length * 100) : 0,
    pagesCovered: coveredPages.length,
    coveredPages
  };
}

async function close() {
  if (client) await client.close();
  client = null;
  subjects = null;
  users = null;
  sessions = null;
}

module.exports = {
  connect,
  close,
  ensureBootstrapUser,
  createUser,
  migrateLegacySubjects,
  findUserByUsername,
  createSession,
  findSession,
  deleteSession,
  listSubjects,
  getSubject,
  findSubjectByName,
  addSubject,
  addTopic,
  toggleTopic,
  deleteTopic,
  deleteSubject,
  getStats
};
