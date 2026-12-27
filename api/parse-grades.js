import { parseGradesRequest } from "../lib/parse-grades-core.js";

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
    const result = await parseGradesRequest(req.body || {}, process.env.GEMINI_API_KEY);
    res.status(result.status).json(result.payload);
  } catch (err) {
    console.error("[/api/parse-grades] Error:", err);
    const message =
      err instanceof Error ? err.message : "حدث خطأ أثناء تحليل الدرجات بالذكاء الاصطناعي.";
    res.status(500).json({ error: message });
  }
}
