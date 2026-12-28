const express = require("express");
const multer = require("multer");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const db = require("../db");
const { extractTopics } = require("./ocr");

const DAILY_LIMIT = 10;
const usage = new Map(); 
const uploadDir = path.join(__dirname, "uploads");
fs.mkdirSync(uploadDir, { recursive: true });
const receivePdf = multer({
  storage: multer.diskStorage({
    destination: uploadDir,
    filename: (req, file, callback) => {
      callback(null, `${crypto.randomBytes(16).toString("hex")}.pdf`);
    }
  }),
  limits: { fileSize: 20 * 1024 * 1024, files: 1 }
}).single("pdf");

module.exports = function uploadRoutes({ renderHome, parsePageRanges }) {
  const router = express.Router();

  router.post("/upload", (req, res, next) => {
    const fail = (message, status = 400) => renderHome(res, req.user.id, message, status).catch(next);
    receivePdf(req, res, async uploadError => {
      try {
        if (uploadError) return await fail("Upload one PDF of 20 MB or less.");
        if (!req.file) {
          return await fail("Choose a PDF file.");
        }

        try {
          const signature = await fs.promises.readFile(req.file.path);
          if (signature.subarray(0, 5).toString() !== "%PDF-") {
            return await fail("Choose a PDF file.");
          }

          const key = `${req.user.id}:${new Date().toISOString().slice(0, 10)}`;
          const used = usage.get(key) || 0;
          if (used >= DAILY_LIMIT) return await fail("You have reached today's upload limit.", 429);
          usage.set(key, used + 1);

          let result;
          try {
            result = await extractTopics(signature);
          } catch (error) {
            console.error(error.message);
            return await fail("Could not read topics from that PDF. Try again or use a clearer scan.", 502);
          }
          res.render("review", { ...result, error: "" });
        } catch (error) {
          throw error;
        } finally {
          await fs.promises.unlink(req.file.path).catch(error => {
            if (error.code !== "ENOENT") console.error(`Could not clean uploaded PDF: ${error.message}`);
          });
        }
      } catch (error) {
        next(error);
      }
    });
  });

  router.post("/upload/save", async (req, res) => {
    const name = String(req.body?.name || "").trim();
    const totalPages = Number(req.body?.totalPages);
    const rows = Object.values(req.body?.topics && typeof req.body.topics === "object" ? req.body.topics : {}).map(row => ({
      title: String(row.title || "").trim(),
      pages: String(row.pages || "").trim(),
      keep: row.keep === "on"
    }));
    const again = (error, status = 400) => res.status(status).render("review", {
      subject: name, totalPages: req.body?.totalPages || "", topics: rows, error
    });

    if (!name || name.length > 120 || !Number.isSafeInteger(totalPages) || totalPages < 1 || totalPages > 10000) {
      return again("Enter a subject name and a page count from 1 to 10,000.");
    }
    const chosen = rows.filter(row => row.keep);
    if (!chosen.length || chosen.length > 40) return again("Keep between 1 and 40 topics.");

    let topics;
    try {
      topics = chosen.map(row => {
        if (!row.title || row.title.length > 120) throw new Error("Each topic needs a title up to 120 characters.");
        return { title: row.title, pages: parsePageRanges(row.pages, totalPages) };
      });
    } catch (error) {
      return again(error.message);
    }

    try {
      const subject = await db.addSubject(name, totalPages, req.user.id, topics);
      res.redirect(`/subjects/${subject._id}`);
    } catch (error) {
      if (error.code === 11000) return again("A subject with that name already exists. Choose another name.", 409);
      throw error;
    }
  });

  return router;
};