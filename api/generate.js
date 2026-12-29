import { GoogleGenAI } from "@google/genai";

const WINDOW_MS = 60_000;
const MAX_REQUESTS_PER_WINDOW = 8;
const requestsByIp = new Map();

function rateLimited(ip) {
  const now = Date.now();
  const recent = (requestsByIp.get(ip) || []).filter((time) => now - time < WINDOW_MS);
  if (recent.length >= MAX_REQUESTS_PER_WINDOW) {
    requestsByIp.set(ip, recent);
    return true;
  }
  recent.push(now);
  requestsByIp.set(ip, recent);
  return false;
}

function buildPrompt(task, data) {
  const topic = String(data.topic || "").trim().slice(0, 500);
  const keyword = String(data.keyword || "").trim().slice(0, 200);
  const channel = String(data.channel || "").trim().slice(0, 120);

  if (!topic) throw new Error("Please provide a video topic.");

  if (task === "titles") {
    return `Create 8 engaging, accurate YouTube title ideas for this topic: "${topic}". Main keyword: "${keyword || "none"}". Avoid misleading clickbait. Return a numbered list only.`;
  }
  if (task === "description") {
    return `Write a useful YouTube video description for this topic: "${topic}". Channel name: "${channel || "the channel"}". Include a concise opening, a natural call to action, placeholder chapters, and 3-5 relevant hashtags. Do not invent facts, links, or timestamps.`;
  }
  if (task === "tags") {
    return `Suggest up to 20 relevant YouTube search tags for this video topic: "${topic}". Return comma-separated tags only. Avoid unrelated or repetitive tags.`;
  }
  if (task === "ideas") {
    return `Suggest 10 distinct YouTube video ideas about "${topic}". For each, provide a short title and one-sentence angle. Avoid repeating the same concept.`;
  }
  throw new Error("Unsupported generation task.");
}

export default async function handler(req, res) {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");

  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method not allowed." });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: "Gemini is not configured. Add GEMINI_API_KEY in Vercel environment variables." });
  }

  const forwarded = req.headers["x-forwarded-for"];
  const ip = (typeof forwarded === "string" ? forwarded.split(",")[0].trim() : "unknown").slice(0, 80);
  if (rateLimited(ip)) {
    return res.status(429).json({ error: "Too many requests. Please wait one minute and try again." });
  }

  try {
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const prompt = buildPrompt(body.task, body);
    const ai = new GoogleGenAI({ apiKey });
    const result = await ai.interactions.create({
      model: process.env.GEMINI_MODEL || "gemini-3.8-flash",
      input: prompt
    });
    const output = String(result.output_text || "").trim();
    if (!output) return res.status(502).json({ error: "Gemini returned an empty response. Please try again." });
    return res.status(200).json({ text: output });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Generation failed.";
    const safeMessage = /Please provide|Unsupported generation/.test(message)
      ? message
      : "AI generation failed. Check your Gemini API key, model access, and quota, then try again.";
    return res.status(400).json({ error: safeMessage });
  }
}