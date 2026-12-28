const path = require("path");
const { createWorker } = require("tesseract.js");

const MAX_PAGES = 30;
const HEADING = /^(?:(?:unit|chapter|module|topic|lesson)\s*[-:]?\s*(?:\d+|[ivx]+)\b|\d{1,2}(?:\.\d{1,2})*\s*[.):]|Q\s*\d+\s*[.):]?)\s*[-:–]?\s*(.+)$/i;

function findTopics(pageTexts) {
  const topics = [];
  const seen = new Set();
  pageTexts.forEach((text, index) => {
    for (const line of text.split("\n")) {
      const match = HEADING.exec(line.trim());
      if (!match) continue;
      const title = match[1].replace(/\s+/g, " ").trim().slice(0, 120);
      if (!/[a-z]{3}/i.test(title) || seen.has(title.toLowerCase())) continue;
      seen.add(title.toLowerCase());
      topics.push({ title, pages: String(index + 1) });
    }
  });
  return topics.slice(0, 40);
}

function findSubject(pageTexts) {
  for (const text of pageTexts.slice(0, 2)) {
    const candidates = text.split("\n").map(line => line.trim().replace(/\s+/g, " "));
    for (const line of candidates) {
      if (
        line.length >= 3 &&
        line.length <= 80 &&
        /[a-z]{3}/i.test(line) &&
        !/^(?:page|chapter|unit|topic|module|contents?|table of contents|index)\b/i.test(line)
      ) {
        return line.slice(0, 120);
      }
    }
  }
  return "";
}

async function extractTopics(pdfBuffer) {
  const { pdf } = await import("pdf-to-img");
  const document = await pdf(pdfBuffer, { scale: 2 });
  if (document.length > MAX_PAGES) throw new Error(`PDF has more than ${MAX_PAGES} pages`);

  const worker = await createWorker("eng", 1, {
    langPath: path.join(path.dirname(require.resolve("@tesseract.js-data/eng/package.json")), "4.0.0_best_int"),
    cacheMethod: "none"
  });
  const pageTexts = [];
  try {
    for await (const image of document) {
      pageTexts.push((await worker.recognize(image)).data.text);
    }
  } finally {
    await worker.terminate();
  }

  const topics = findTopics(pageTexts);
  return {
    subject: findSubject(pageTexts),
    totalPages: document.length,
    topics: topics.length ? topics : pageTexts.map((_, i) => ({ title: "", pages: String(i + 1) }))
  };
}

module.exports = { extractTopics, findTopics };