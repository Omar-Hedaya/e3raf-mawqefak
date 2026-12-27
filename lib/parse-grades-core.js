import { GoogleGenAI, Type } from "@google/genai";

const GEMINI_MODEL = (process.env.GEMINI_MODEL || "").trim() || "gemini-helium";
const FALLBACK_GEMINI_MODEL = "gemini-4-hydrogen";

const RETRY_DELAY_MS = 5000;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getErrorStatus(err) {
  return err?.status ?? err?.code ?? err?.response?.status;
}

function getErrorMessage(err) {
  return String(err?.message || err || "");
}

function isTransientGeminiError(err) {
  if (!err) return false;
  const status = getErrorStatus(err);
  if (status === 503 || status === 429 || status === "UNAVAILABLE" || status === "RESOURCE_EXHAUSTED") {
    return true;
  }
  const msg = getErrorMessage(err);
  return /\b(503|429|UNAVAILABLE|RESOURCE_EXHAUSTED|quota)\b|high demand/i.test(msg);
}

function mapGeminiErrorToArabic(err) {
  console.error("[/api/parse-grades] Gemini error:", err);
  const status = getErrorStatus(err);
  const msg = getErrorMessage(err);

  if (status === 503 || status === "UNAVAILABLE" || /\b(503|UNAVAILABLE)\b|high demand/i.test(msg)) {
    return {
      status: 503,
      payload: { error: "السيرفر عليه ضغط مؤقت دلوقتي — استنى 10 ثواني وجرب تاني." },
    };
  }

  if (
    status === 429 ||
    status === "RESOURCE_EXHAUSTED" ||
    /\b(429|RESOURCE_EXHAUSTED|quota)\b/i.test(msg)
  ) {
    return {
      status: 429,
      payload: { error: "الخدمة وصلت للحد المؤقت للاستخدام — حاول تاني بعد دقيقة." },
    };
  }

  return {
    status: 500,
    payload: { error: "تعذر تحليل الدرجات حالياً، تأكد من وضوح النص أو الملف وحاول مرة تانية." },
  };
}

async function generateContentWithRetry(ai, params) {
  try {
    return await ai.models.generateContent({ ...params, model: GEMINI_MODEL });
  } catch (err) {
    if (!isTransientGeminiError(err)) throw err;
    const retryModel = GEMINI_MODEL !== FALLBACK_GEMINI_MODEL ? FALLBACK_GEMINI_MODEL : GEMINI_MODEL;
    console.warn(
      `[/api/parse-grades] Model "${GEMINI_MODEL}" failed with transient error; waiting ${RETRY_DELAY_MS}ms and retrying once with "${retryModel}".`
    );
    await sleep(RETRY_DELAY_MS);
    return await ai.models.generateContent({ ...params, model: retryModel });
  }
}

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
              description: "Exact Arabic subject name from activeSubjects or clean extracted name.",
            },
            mid1: {
              type: Type.NUMBER,
              nullable: true,
              description: "First midterm score or null.",
            },
            mid2: {
              type: Type.NUMBER,
              nullable: true,
              description: "Second midterm score or null.",
            },
            coursework: {
              type: Type.NUMBER,
              nullable: true,
              description: "Coursework/quizzes/practical score (excluding mid1/mid2 if separated, or total coursework if only one combined coursework column is shown) or null.",
            },
            final: {
              type: Type.NUMBER,
              nullable: true,
              description: "Final exam score or null.",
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
            note: {
              type: Type.STRING,
              description: "Optional short Arabic note (e.g. bonus breakdown like 'تشمل +2 درجة بونص (الدرجة الأصلية 1/5)'), or empty string.",
            },
          },
          required: ["matchedId", "name", "score", "max", "tbd", "note"],
        },
      },
    },
    required: ["items"],
  };
}

export async function parseGradesRequest(body = {}, apiKey = process.env.GEMINI_API_KEY) {
  if (!apiKey) {
    return {
      status: 503,
      payload: {
        error: "مفتاح Gemini API غير مضبوط على الخادم (GEMINI_API_KEY).",
      },
    };
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });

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
      return {
        status: 400,
        payload: {
          error: "يرجى رفع ملف (صورة / PDF / Excel / CSV) أو إدخال نص الدرجات.",
        },
      };
    }

    if (textContent.length > 150000) {
      return {
        status: 400,
        payload: {
          error: "حجم النص أو الجدول كبير جداً، يرجى تقليصه.",
        },
      };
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
      textContent
        ? `\nExtracted document/table text:\n${textContent}`
        : "\nAnalyze the attached document/image carefully and extract the grades.",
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

    try {
      const response = await generateContentWithRetry(ai, {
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
      return { status: 200, payload: { grades } };
    } catch (err) {
      return mapGeminiErrorToArabic(err);
    }
  }

  // Legacy single-subject bulk entry mode
  const { text, existingAssessments } = body;

  if (!text || typeof text !== "string" || !text.trim()) {
    return {
      status: 400,
      payload: { error: "يرجى إدخال نص الدرجات المراد تحليله." },
    };
  }

  if (text.length > 5000) {
    return {
      status: 400,
      payload: { error: "النص طويل جداً، يرجى اختصاره لأقل من 5000 حرف." },
    };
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

  try {
    const response = await generateContentWithRetry(ai, {
      contents: prompt,
      config: {
        systemInstruction: [
          "You extract university coursework grades from Arabic or English text (e.g. 'Quiz 1: 4/5, Midterm: 18/20, حضور 5 من 5, كويز 2 لسه').",
          "For each parsed grade item:",
          "1. Match it to an existing assessment card from the provided JSON list whenever it clearly refers to the same assessment (e.g. 'Midterm' / 'Mid 1' / 'ميد 1' -> 'الميدتيرم الأول', 'Midterm 2' / 'ميد 2' -> 'الميدتيرم الثاني', 'Quiz 1' / 'كويز 1' -> 'كويز 1', 'Attendance' / 'حضور' -> 'الحضور', 'Assignment' / 'Project' / 'مشروع' / 'شيت' -> 'أسايمنت / مشروع'). Put the matched card's id in matchedId; if it does not match any existing card, set matchedId to ''.",
          "2. Extract numeric score and max. If the user only provides a score without a max (e.g. 'Quiz 1: 4'), use the matched card's max if available, otherwise infer a reasonable max (e.g. 5 or 10 or 20).",
          "3. If the item explicitly indicates it hasn't been taken/graded yet (e.g. 'لسه', 'TBD', 'pending', '?'), set tbd=true and score=0; otherwise tbd=false.",
          "4. Keep name clean and concise in Arabic (using the matched card's name if matched).",
          "5. Bonus / Extra Credit Handling (بونص / bonus / extra credit): NEVER create a separate card with an inflated max (like 2/5) that hurts the student's percentage.",
          "   - If bonus points are tied to a specific item (e.g., Assignment 1/5 + 2 bonus), add the bonus directly to that item's score (score: 3, keeping max: 5) and set note to a clear Arabic explanation like 'تشمل +2 درجة بونص (الدرجة الأصلية 1/5)'.",
          "   - If bonus points are general / not tied to a specific item, create a single bonus card with matchedId: '', name: 'بونص إضافي', score: <bonus points>, max: 0, tbd: false, note: 'درجات بونص إضافية'.",
          "   - Otherwise set note to ''.",
        ].join(" "),
        responseMimeType: "application/json",
        responseSchema: buildBulkSingleSchema(),
      },
    });

    const rawJson = (response.text ?? "{}").trim();
    const parsed = JSON.parse(rawJson);
    const items = Array.isArray(parsed.items) ? parsed.items : [];
    return { status: 200, payload: { items } };
  } catch (err) {
    return mapGeminiErrorToArabic(err);
  }
}
