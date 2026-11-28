import express from "express";
import path from "path";
import { fileURLToPath } from "url";
import { GoogleGenAI, Type } from "@google/genai";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json({ limit: "1mb" }));

interface ExistingAssessment {
  id: string;
  name: string;
  max?: number;
}

app.post("/api/parse-grades", async (req, res) => {
  try {
    const { text, existingAssessments } = req.body as {
      text?: string;
      existingAssessments?: ExistingAssessment[];
    };

    if (!text || typeof text !== "string" || !text.trim()) {
      res.status(400).json({ error: "يرجى إدخال نص الدرجات المراد تحليله." });
      return;
    }

    if (text.length > 5000) {
      res.status(400).json({ error: "النص طويل جداً، يرجى اختصاره لأقل من 5000 حرف." });
      return;
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      res.status(503).json({
        error: "مفتاح Gemini API غير مضبوط على الخادم (GEMINI_API_KEY).",
      });
      return;
    }

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });

    const cardsList = Array.isArray(existingAssessments)
      ? existingAssessments.map((a) => ({
          id: String(a.id || ""),
          name: String(a.name || ""),
          max: Number(a.max) || 0,
        }))
      : [];

    const prompt = [
      "Parse the student's pasted grades text into structured assessment items.",
      "Existing assessment cards for this subject (JSON):",
      JSON.stringify(cardsList),
      "",
      "Student pasted text:",
      text.trim(),
    ].join("\n");

    const response = await ai.models.generateContent({
      model: "gemini-4-hydrogen",
      contents: prompt,
      config: {
        systemInstruction: [
          "You extract university coursework grades from Arabic or English text (e.g. 'Quiz 1: 4/5, Midterm: 18/20, حضور 5 من 5, كويز 2 لسه').",
          "For each parsed grade item:",
          "1. Match it to an existing assessment card from the provided JSON list whenever it clearly refers to the same assessment (e.g. 'Midterm' / 'Mid 1' / 'ميد 1' -> 'الميدتيرم الأول', 'Midterm 2' / 'ميد 2' -> 'الميدتيرم الثاني', 'Quiz 1' / 'كويز 1' -> 'كويز 1', 'Attendance' / 'حضور' -> 'الحضور', 'Assignment' / 'Project' / 'مشروع' / 'شيت' -> 'أسايمنت / مشروع'). Put the matched card's id in matchedId; if it does not match any existing card, set matchedId to ''.",
          "2. Extract numeric score and max. If the user only provides a score without a max (e.g. 'Quiz 1: 4'), use the matched card's max if available, otherwise infer a reasonable max (e.g. 5 or 10 or 20).",
          "3. If the item explicitly indicates it hasn't been taken/graded yet (e.g. 'لسه', 'TBD', 'pending', '?'), set tbd=true and score=0; otherwise tbd=false.",
          "4. Keep name clean and concise in Arabic (using the matched card's name if matched).",
        ].join(" "),
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            items: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  matchedId: {
                    type: Type.STRING,
                    description: "ID of matched existing assessment card, or empty string",
                  },
                  name: {
                    type: Type.STRING,
                    description: "Assessment name",
                  },
                  score: {
                    type: Type.NUMBER,
                    description: "Numeric score earned",
                  },
                  max: {
                    type: Type.NUMBER,
                    description: "Maximum score",
                  },
                  tbd: {
                    type: Type.BOOLEAN,
                    description: "Whether the assessment is pending / not yet taken",
                  },
                },
                required: ["matchedId", "name", "score", "max", "tbd"],
              },
            },
          },
          required: ["items"],
        },
      },
    });

    const rawJson = (response.text ?? "{}").trim();
    const parsed = JSON.parse(rawJson) as { items?: unknown[] };
    const items = Array.isArray(parsed.items) ? parsed.items : [];
    res.json({ items });
  } catch (err) {
    console.error("[/api/parse-grades] Error:", err);
    const message =
      err instanceof Error ? err.message : "حدث خطأ أثناء تحليل الدرجات بالذكاء الاصطناعي.";
    res.status(500).json({ error: message });
  }
});

// Serve bundled client-side libraries directly from node_modules
app.get("/vendor/lz-string.min.js", (_req, res) => {
  res.sendFile(path.join(__dirname, "node_modules/lz-string/libs/lz-string.min.js"));
});

app.get("/vendor/qrcode.js", (_req, res) => {
  res.sendFile(path.join(__dirname, "node_modules/qrcode-generator/dist/qrcode.js"));
});

app.get("/", (_req, res) => {
  res.setHeader("Cache-Control", "no-cache");
  res.sendFile(path.join(__dirname, "index.html"));
});

app.use(
  express.static(__dirname, {
    index: "index.html",
    setHeaders: (res, filePath) => {
      if (filePath.endsWith("index.html") || filePath.endsWith("subjects.json")) {
        res.setHeader("Cache-Control", "no-cache");
      }
    },
  })
);

app.listen(PORT, "0.0.0.0", () => {
  console.log(`E3raf Mawqefak server running on http://0.0.0.0:${PORT}`);
});
