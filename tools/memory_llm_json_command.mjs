#!/usr/bin/env node
import { readStdinIfPiped } from "../lib/memory_lib.mjs";

const prompt = readStdinIfPiped();

if (!prompt) {
  console.error("Usage: echo '<judge/distill prompt>' | node tools/memory_llm_json_command.mjs");
  process.exit(1);
}

const baseUrl = (process.env.MEMORY_LLM_BASE_URL || process.env.OPENAI_BASE_URL || "https://api.openai.com/v1")
  .replace(/\/+$/, "");
const apiKey = process.env.MEMORY_LLM_API_KEY || process.env.OPENAI_API_KEY || "";
const model = process.env.MEMORY_LLM_MODEL || process.env.OPENAI_MODEL || "gpt-4.1-mini";
const timeoutMs = Number(process.env.MEMORY_LLM_TIMEOUT_MS || 60_000);
const temperature = Number(process.env.MEMORY_LLM_TEMPERATURE || 0);

function extractJsonObject(text) {
  const raw = String(text || "").trim();
  if (!raw) throw new Error("LLM returned empty content");
  try {
    JSON.parse(raw);
    return raw;
  } catch {
    const match = raw.match(/\{[\s\S]*\}/);
    if (!match) throw new Error("LLM output did not contain a JSON object");
    JSON.parse(match[0]);
    return match[0];
  }
}

if (process.env.MEMORY_LLM_MOCK_RESPONSE) {
  try {
    process.stdout.write(`${extractJsonObject(process.env.MEMORY_LLM_MOCK_RESPONSE)}\n`);
    process.exit(0);
  } catch (error) {
    console.error(`Invalid MEMORY_LLM_MOCK_RESPONSE: ${error.message}`);
    process.exit(2);
  }
}

if (!apiKey && !process.env.MEMORY_LLM_ALLOW_NO_KEY) {
  console.error(
    "Missing MEMORY_LLM_API_KEY or OPENAI_API_KEY. Set MEMORY_LLM_ALLOW_NO_KEY=1 only for local test servers that do not require auth.",
  );
  process.exit(2);
}

const controller = new AbortController();
const timer = setTimeout(() => controller.abort(), timeoutMs);

try {
  const response = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    signal: controller.signal,
    headers: {
      "content-type": "application/json",
      ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
    },
    body: JSON.stringify({
      model,
      temperature,
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content:
            "You are a strict JSON generator. Return exactly one valid JSON object and no markdown or commentary.",
        },
        { role: "user", content: prompt },
      ],
    }),
  });

  const body = await response.text();
  if (!response.ok) {
    throw new Error(`LLM HTTP ${response.status}: ${body.slice(0, 1000)}`);
  }
  const parsed = JSON.parse(body);
  const content = parsed.choices?.[0]?.message?.content ?? parsed.output_text ?? "";
  process.stdout.write(`${extractJsonObject(content)}\n`);
} catch (error) {
  console.error(`memory_llm_json_command failed: ${error.message}`);
  process.exit(error.name === "AbortError" ? 124 : 1);
} finally {
  clearTimeout(timer);
}
