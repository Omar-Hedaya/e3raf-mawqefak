import { GoogleGenAI, Type } from "@google/genai";

function buildSmartImportSchema() {
  return {
    type: Type.OBJECT,
    properties: {
      grades: {
        type: Type.ARRAY,
        description: "List of extracted subject grades matched to the student's active subjects.",
        items: {
          type: Type.OBJECT,
          properties: {
            subject_match: {
              type: Type.STRING,
              description: "Exact Arabic subject name from the provided active subjects list (or best clean subject name if none match).",
            },
            mid1: {
              type: Type.NUMBER,
              nullable: true,
              description: "First midterm score, or null if missing/unannounced.",
            },
            mid2: {
              type: Type.NUMBER,
              nullable: true,
              description: "Second midterm score, or null if missing/unannounced.",
            },
            coursework: {
              type: Type.NUMBER,
              nullable: true,
              description: "Coursework / quizzes / practical / year work score (excluding mid1/mid2 if separated, or total coursework if only total is shown), or null if missing.",
            },
            final: {
              type: Type.NUMBER,
              nullable: true,
              description: "Final exam score, or null if missing/unannounced.",
            },
          },
          required: ["subject_match", "mid1", "mid2", "coursework", "final"],
        },
      },
    },
    required: ["grades"],
  };
}

function buildBulkSingleSchema() {
  return {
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
  };
}

export default async function handler(req, res) {
  if (req.method === "OPTIONS") {
    res.status(204).end();
    return;
  }

  if (req.method !== "POST") {
    res.status(405).json({ error: "Method Not Allowed" });
    return;
  }

  try {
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

    const body = req.body || {};

    if (body.mode === "smart_import") {
      const activeSubjects = Array.isArray(body.activeSubjects)
        ? body.activeSubjects.map((s) => String(s || "").trim()).filter(Boolean)
        : [];
      const studentIdentifier = typeof body.studentIdentifier === "string"
        ? body.studentIdentifier.trim()
        : "";
      const textContent = typeof body.text === "string" ? body.text.trim() : "";
      const fileData = body.fileData && typeof body.fileData === "object" ? body.fileData : null;

      if (!textContent && (!fileData || !fileData.base64 || !fileData.mimeType)) {
        res.status(400).json({ error: "يرجى رفع ملف (صورة / PDF / Excel / CSV) أو إدخال نص الدرجات." });
        return;
      }

      if (textContent.length > 150000) {
        res.status(400).json({ error: "حجم النص أو الجدول كبير جداً، يرجى تقليصه." });
        return;
      }

      const systemInstruction = [
        "You are an expert university academic grade extractor for Egyptian/Arabic engineering and university students.",
        "Your job is to extract grades from uploaded screenshots, PDFs, or CSV/Excel text and return strict JSON.",
        "Rules:",
        "1. Match each extracted course/subject to the closest exact Arabic subject name from the provided activeSubjects list, even if the input uses English names, course codes, abbreviations, or slightly different Arabic phrasing.",
        "2. If a student name or university ID (studentIdentifier) is provided AND the input appears to be a multi-student class/group grade sheet, extract ONLY the grades belonging to that specific student. If it is an individual transcript/card for one student, extract all visible subjects.",
        "3. Map scores cleanly into: mid1 (First Midterm), mid2 (Second Midterm), coursework (quizzes, practical, lab, attendance, assignments, year work — or total coursework if only one combined coursework column is shown without mid1/mid2), and final (Final Exam score).",
        "4. Return null for any score that is missing, blank, pending, absent/TBD, or unannounced. NEVER guess or fabricate numbers.",
      ].join(" ");

      const promptText = [
        "Active subjects in the student's app (use these exact Arabic strings for subject_match whenever possible):",
        JSON.stringify(activeSubjects),
        studentIdentifier
          ? `Target Student Name / University ID (filter if this is a multi-student sheet): "${studentIdentifier}"`
          : "No specific student name/ID provided (treat as individual grade report unless clearly specified).",
        textContent ? `\nExtracted document/table text:\n${textContent}` : "\nAnalyze the attached document/image carefully and extract the grades.",
      ].join("\n");

      const parts = [];
      if (fileData && fileData.base64 && fileData.mimeType) {
        parts.push({
          inlineData: {
            mimeType: String(fileData.mimeType),
            data: String(fileData.base64),
          },
        });
      }
      parts.push({ text: promptText });

      const response = await ai.models.generateContent({
        model: "gemini-4-hydrogen",
        contents: { parts },
        config: {
          systemInstruction,
          responseMimeType: "application/json",
          responseSchema: buildSmartImportSchema(),
        },
      });

      const rawJson = (response.text ?? "{}").trim();
      const parsed = JSON.parse(rawJson);
      const grades = Array.isArray(parsed.grades) ? parsed.grades : [];
      res.json({ grades });
      return;
    }

    // Legacy single-subject bulk entry mode
    const { text, existingAssessments } = body;
    if (!text || typeof text !== "string" || !text.trim()) {
      res.status(400).json({ error: "يرجى إدخال نص الدرجات المراد تحليله." });
      return;
    }
    if (text.length > 5000) {
      res.status(400).json({ error: "النص طويل جداً، يرجى اختصاره لأقل من 5000 حرف." });
      return;
    }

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
          "1. Match it to an existing assessment card from the provided JSON list whenever it clearly refers to the same assessment. Put the matched card's id in matchedId; if it does not match any existing card, set matchedId to ''.",
          "2. Extract numeric score and max. If the user only provides a score without a max, use the matched card's max if available, otherwise infer a reasonable max.",
          "3. If the item explicitly indicates it hasn't been taken/graded yet (e.g. 'لسه', 'TBD', 'pending', '?'), set tbd=true and score=0; otherwise tbd=false.",
          "4. Keep name clean and concise in Arabic (using the matched card's name if matched).",
        ].join(" "),
        responseMimeType: "application/json",
        responseSchema: buildBulkSingleSchema(),
      },
    });

    const rawJson = (response.text ?? "{}").trim();
    const parsed = JSON.parse(rawJson);
    const items = Array.isArray(parsed.items) ? parsed.items : [];
    res.json({ items });
  } catch (err) {
    console.error("[/api/parse-grades] Error:", err);
    const message =
      err instanceof Error ? err.message : "حدث خطأ أثناء تحليل الدرجات بالذكاء الاصطناعي.";
    res.status(500).json({ error: message });
  }
}
