import express from "express";
import cors from "cors";
import multer from "multer";
import fs from "fs";
import fetch from "node-fetch";
import pdfParse from "pdf-parse";
import dotenv from "dotenv";
import { ChromaClient } from "chromadb";
import { pipeline } from "@xenova/transformers";
import path from "path";
import { fileURLToPath } from "url";
import FormData from "form-data";

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, "dist")));

const upload = multer({
  dest: "data/",
  limits: { fileSize: 50 * 1024 * 1024 }, // 50MB
});

/* =========================
   Load Models
========================= */
let embedder;
async function loadModel() {
  try {
    embedder = await pipeline("feature-extraction", "Xenova/all-MiniLM-L6-v2");
    console.log("✅ Embedding model loaded");
  } catch (err) {
    console.error("❌ Failed to load embedding model:", err);
    process.exit(1);
  }
}

const chroma = new ChromaClient({ path: "http://localhost:8000" });
let collection;

async function initDB() {
  try {
    collection = await chroma.getOrCreateCollection({ name: "meetings" });
    console.log("✅ Chroma DB ready");
  } catch (err) {
    console.error("❌ Failed to connect to ChromaDB:", err);
    process.exit(1);
  }
}

await loadModel();
await initDB();

/* =========================
   Audio Transcription (Whisper)
========================= */
async function transcribeAudio(filePath, fileName) {
  console.log(`🎙️ Transcribing: ${fileName}`);

  const formData = new FormData();
  formData.append("file", fs.createReadStream(filePath), {
    filename: fileName, 
    contentType: "audio/mpeg",
  });
  formData.append("model", "whisper-large-v3");
  formData.append("response_format", "text");

  try {
    const response = await fetch(
      "https://api.groq.com/openai/v1/audio/transcriptions",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${process.env.GROQ_API_KEY}`,
          ...formData.getHeaders(),
        },
        body: formData,
      },
    );

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`Transcription failed: ${response.status} - ${error}`);
    }

    const text = await response.text();
    console.log(`✅ Transcription complete: ${text.length} characters`);
    return text;
  } catch (err) {
    console.error("Transcription error:", err);
    throw err;
  }
}

/* =========================
   Text Processing
========================= */
function splitTextSmart(text, chunkSize = 500, overlap = 50) {
  if (!text || text.trim().length === 0) return [];

  const paragraphs = text.split(/\n\s*\n/).filter((p) => p.trim().length > 0);
  const chunks = [];
  let currentChunk = [];
  let currentLength = 0;

  for (const paragraph of paragraphs) {
    const sentences = paragraph.match(/[^.!?]+[.!?]+/g) || [paragraph];

    for (const sentence of sentences) {
      const words = sentence
        .trim()
        .split(/\s+/)
        .filter((w) => w.length > 0);

      if (currentLength + words.length > chunkSize && currentChunk.length > 0) {
        chunks.push(currentChunk.join(" "));
        const lastSentence = currentChunk[currentChunk.length - 1];
        currentChunk =
          overlap > 0 ? [lastSentence, sentence.trim()] : [sentence.trim()];
        currentLength = currentChunk
          .join(" ")
          .split(/\s+/)
          .filter((w) => w.length > 0).length;
      } else {
        currentChunk.push(sentence.trim());
        currentLength += words.length;
      }
    }
  }

  if (currentChunk.length > 0) {
    chunks.push(currentChunk.join(" "));
  }

  return chunks.filter((c) => c.trim().length > 50);
}

/* =========================
   Hybrid Search
========================= */
async function hybridSearch(queryEmbedding, queryText, meetingNames) {
  const allResults = [];
  const stopWords = new Set([
    "the",
    "a",
    "an",
    "is",
    "are",
    "was",
    "were",
    "be",
    "been",
    "have",
    "has",
    "had",
    "do",
    "does",
    "did",
    "will",
    "would",
    "could",
    "should",
    "may",
    "might",
    "must",
    "to",
    "of",
    "in",
    "for",
    "on",
    "with",
    "at",
    "by",
    "from",
    "as",
    "and",
    "but",
    "or",
    "if",
    "because",
    "that",
    "this",
    "these",
    "those",
    "i",
    "you",
    "he",
    "she",
    "it",
    "we",
    "they",
  ]);

  const keywords = queryText
    .toLowerCase()
    .replace(/[?.,!;:"'()]/g, "")
    .split(/\s+/)
    .filter((w) => w.length > 2 && !stopWords.has(w));

  for (const meetingName of meetingNames) {
    try {
      const semanticResults = await collection.query({
        queryEmbeddings: [queryEmbedding],
        nResults: 5,
        where: { meetingName },
      });

      let allDocs = { documents: [] };
      try {
        allDocs = await collection.get({ where: { meetingName } });
      } catch (e) {}

      const keywordMatches = [];
      if (allDocs.documents && keywords.length > 0) {
        allDocs.documents.forEach((doc, idx) => {
          if (!doc) return;
          const docLower = doc.toLowerCase();
          const matchCount = keywords.filter((kw) =>
            docLower.includes(kw),
          ).length;
          if (matchCount > 0)
            keywordMatches.push({ doc, score: matchCount, idx });
        });
      }

      const seenTexts = new Set();

      if (semanticResults.documents && semanticResults.documents[0]) {
        semanticResults.documents[0].forEach((doc, idx) => {
          if (!doc || seenTexts.has(doc.slice(0, 100))) return;
          seenTexts.add(doc.slice(0, 100));
          allResults.push({
            text: doc,
            score: semanticResults.distances?.[0]?.[idx] || 0.5,
            source: meetingName,
            type: "semantic",
          });
        });
      }

      keywordMatches
        .sort((a, b) => b.score - a.score)
        .slice(0, 3)
        .forEach((match) => {
          if (seenTexts.has(match.doc.slice(0, 100))) return;
          seenTexts.add(match.doc.slice(0, 100));
          allResults.push({
            text: match.doc,
            score: 0.3 + match.score * 0.1,
            source: meetingName,
            type: "keyword",
          });
        });
    } catch (err) {
      console.error(`Search error for ${meetingName}:`, err.message);
    }
  }

  return allResults.sort((a, b) => a.score - b.score).slice(0, 5);
}

/* =========================
   Prompts
========================= */
function buildSystemPrompt() {
  return `You are an AI Meeting Assistant. Analyze meeting transcripts and answer accurately.

Rules:
1. Answer ONLY from the provided context
2. If not found, say "I couldn't find this information"
3. Be concise, use bullet points
4. Mention speakers when relevant`;
}

function buildUserPrompt(context, question, isSummarize, meetingNames) {
  if (isSummarize) {
    return `Meeting(s): ${meetingNames.join(", ")}

Transcript:
${context}

Summarize with:
- Main topics
- Key decisions  
- Action items (who/what/when)

Keep under 200 words.`;
  }

  return `Meeting(s): ${meetingNames.join(", ")}

Transcript:
${context}

Question: ${question}

Answer concisely based only on the transcript.`;
}

/* =========================
   API Routes
========================= */

app.post("/upload", upload.single("file"), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: "No file uploaded" });
    }

    const filePath = req.file.path;
    const originalName = req.file.originalname;
    const meetingName = req.body.meetingName || originalName;
    const mimeType = req.file.mimetype;

    console.log(`📤 Upload: ${originalName} (${mimeType})`);

    let text = "";

    if (mimeType === "application/pdf") {
      const buffer = fs.readFileSync(filePath);
      const pdfData = await pdfParse(buffer);
      text = pdfData.text;
    } else if (mimeType.startsWith("text/") || originalName.endsWith(".txt")) {
      text = fs.readFileSync(filePath, "utf-8");
    } else if (
      mimeType.startsWith("audio/") ||
      originalName.match(/\.(mp3|wav|m4a|ogg|webm)$/i)
    ) {
      try {
        text = await transcribeAudio(filePath, originalName);
      } catch (transErr) {
        return res.status(500).json({
          error: "Transcription failed",
          details: transErr.message,
        });
      }
    } else {
      return res.status(400).json({
        error: "Unsupported file type",
        supported: "PDF, TXT, MP3, WAV, M4A, OGG",
      });
    }

    if (!text || text.trim().length === 0) {
      return res.status(400).json({ error: "No text content extracted" });
    }

    const chunks = splitTextSmart(text);
    console.log(`📝 Created ${chunks.length} chunks`);

    const timestamp = Date.now();
    for (let i = 0; i < chunks.length; i++) {
      try {
        const emb = await embedder(chunks[i], {
          pooling: "mean",
          normalize: true,
        });
        const embedding = Array.from(emb.data);

        await collection.add({
          ids: [`${meetingName}-${timestamp}-${i}`],
          embeddings: [embedding],
          documents: [chunks[i]],
          metadatas: [
            {
              meetingName,
              chunkIndex: i,
              totalChunks: chunks.length,
              sourceType: mimeType.startsWith("audio/") ? "audio" : "text",
            },
          ],
        });
      } catch (embErr) {
        console.error(`Chunk ${i} error:`, embErr.message);
      }
    }

    try {
      fs.unlinkSync(filePath);
    } catch (e) {}

    const sourceType = mimeType.startsWith("audio/")
      ? "audio transcribed"
      : "document";
    console.log(`✅ Upload complete: ${meetingName} (${sourceType})`);

    res.json({
      message: `Meeting "${meetingName}" uploaded successfully`,
      type: sourceType,
      chunks: chunks.length,
      characters: text.length,
    });
  } catch (err) {
    console.error("Upload error:", err);
    res.status(500).json({ error: "Upload failed", details: err.message });
  }
});

// List Meetings
app.get("/meetings", async (req, res) => {
  try {
    const allDocs = await collection.get({ include: ["metadatas"] });
    const meetingsSet = new Set();

    if (allDocs.metadatas) {
      allDocs.metadatas.forEach((meta) => {
        if (meta?.meetingName) meetingsSet.add(meta.meetingName);
      });
    }

    res.json({ meetings: Array.from(meetingsSet).sort() });
  } catch (err) {
    res.status(500).json({ error: "Failed to get meetings" });
  }
});

// Ask Question
app.post("/ask", async (req, res) => {
  try {
    const { question, summarize, meetingName } = req.body;

    if (!question) return res.status(400).json({ error: "No question" });

    const meetings = Array.isArray(meetingName)
      ? meetingName.filter((m) => m)
      : [meetingName].filter((m) => m);

    if (meetings.length === 0) {
      return res.status(400).json({ error: "No meeting selected" });
    }

    const qEmb = await embedder(question, { pooling: "mean", normalize: true });
    const qEmbedding = Array.from(qEmb.data);

    const searchResults = await hybridSearch(qEmbedding, question, meetings);

    if (searchResults.length === 0) {
      return res.json({
        answer:
          "I couldn't find relevant information in the selected meeting(s).",
        context: [],
      });
    }

    const MAX_CHARS = 4000;
    let contextText = searchResults
      .map((r, i) => `[${i + 1}] From "${r.source}": ${r.text}`)
      .join("\n\n");

    if (contextText.length > MAX_CHARS) {
      contextText = contextText.substring(0, MAX_CHARS) + "\n[...]";
    }

    const requestBody = {
      model: "llama-3.1-8b-instant",
      messages: [
        { role: "system", content: buildSystemPrompt() },
        {
          role: "user",
          content: buildUserPrompt(contextText, question, summarize, meetings),
        },
      ],
      temperature: 0.3,
      max_tokens: 1024,
    };

    const chatRes = await fetch(
      "https://api.groq.com/openai/v1/chat/completions",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${process.env.GROQ_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(requestBody),
      },
    );

    const responseText = await chatRes.text();

    if (!chatRes.ok) {
      throw new Error(
        `API error ${chatRes.status}: ${responseText.substring(0, 200)}`,
      );
    }

    const chatData = JSON.parse(responseText);
    const answer = chatData.choices?.[0]?.message?.content || "No answer";

    res.json({
      answer: answer.trim(),
      context: searchResults.map((r) => r.text),
    });
  } catch (err) {
    console.error("Ask error:", err);
    res.status(500).json({ error: "Failed", details: err.message });
  }
});

// Health check
app.get("/health", (req, res) => {
  res.json({
    status: "ok",
    audio: "whisper-large-v3 (Groq)",
    model: "llama-3.1-8b-instant",
  });
});

// Serve React
app.get("*", (req, res) => {
  res.sendFile(path.join(__dirname, "dist", "index.html"));
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`🚀 Server: http://localhost:${PORT}`);
  console.log(`🎙️  Audio transcription: Enabled (Whisper)`);
  console.log(`💡 Supported: PDF, TXT, MP3, WAV, M4A`);
});
