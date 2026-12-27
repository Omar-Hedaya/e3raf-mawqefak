import express from "express";
import path from "path";
import { fileURLToPath } from "url";
import { parseGradesRequest, type ParseGradesRequestBody } from "./lib/parse-grades-core.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json({ limit: "15mb" }));

app.post("/api/parse-grades", async (req, res) => {
  try {
    const body = (req.body || {}) as ParseGradesRequestBody;
    const result = await parseGradesRequest(body, process.env.GEMINI_API_KEY);
    res.status(result.status).json(result.payload);
  } catch (err) {
    console.error("[/api/parse-grades] Error:", err);
    const message =
      err instanceof Error ? err.message : "حدث خطأ أثناء تحليل الدرجات بالذكاء الاصطناعي.";
    res.status(500).json({ error: message });
  }
});

// Serve bundled client-side libraries directly from vendor/ (with node_modules fallback)
app.get("/vendor/lz-string.min.js", (_req, res) => {
  res.sendFile(path.join(__dirname, "vendor/lz-string.min.js"));
});

app.get("/vendor/qrcode.js", (_req, res) => {
  res.sendFile(path.join(__dirname, "vendor/qrcode.js"));
});

app.get("/vendor/xlsx.full.min.js", (_req, res) => {
  res.sendFile(path.join(__dirname, "vendor/xlsx.full.min.js"));
});

app.get("/", (_req, res) => {
  res.setHeader("Cache-Control", "no-cache");
  res.sendFile(path.join(__dirname, "index.html"));
});

app.use(
  express.static(__dirname, {
    index: "index.html",
    setHeaders: (res, filePath) => {
      if (
        filePath.endsWith("index.html") ||
        filePath.endsWith("subjects.json") ||
        filePath.endsWith("sw.js")
      ) {
        res.setHeader("Cache-Control", "no-cache");
      }
    },
  })
);

app.listen(PORT, "0.0.0.0", () => {
  console.log(`E3raf Mawqefak server running on http://0.0.0.0:${PORT}`);
});
