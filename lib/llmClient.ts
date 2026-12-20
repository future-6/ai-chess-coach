export type ActiveLLMProvider = "gemini" | "openai" | "fallback";

export interface LLMCallParams {
  systemPrompt: string;
  userPrompt: string;
  temperature?: number;
  maxTokens?: number;
}

export interface LLMCallResult {
  text: string;
  provider: ActiveLLMProvider;
}

/**
 * Determine which LLM provider is configured via environment variables.
 * Set COACH_PROVIDER to "gemini" | "openai" | "fallback" to override auto-detection.
 */
export function resolveProvider(): ActiveLLMProvider {
  const forced = process.env.COACH_PROVIDER?.trim().toLowerCase();
  if (forced === "fallback") return "fallback";
  if (forced === "gemini" && process.env.GEMINI_API_KEY?.trim()) return "gemini";
  if (forced === "openai" && process.env.OPENAI_API_KEY?.trim()) return "openai";

  if (process.env.GEMINI_API_KEY?.trim()) return "gemini";
  if (process.env.OPENAI_API_KEY?.trim()) return "openai";
  return "fallback";
}

async function callGemini({
  systemPrompt,
  userPrompt,
  temperature = 0.45,
  maxTokens = 220,
}: LLMCallParams): Promise<string> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not configured");
  }
  const model = process.env.GEMINI_MODEL?.trim() || "gemini-2.5-flash";
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      systemInstruction: {
        parts: [{ text: systemPrompt }],
      },
      contents: [
        {
          role: "user",
          parts: [{ text: userPrompt }],
        },
      ],
      generationConfig: {
        temperature,
        maxOutputTokens: maxTokens,
      },
    }),
    signal: AbortSignal.timeout(12000),
  });

  if (!res.ok) {
    const errBody = await res.text().catch(() => "");
    throw new Error(`Gemini API error (${res.status}): ${errBody.slice(0, 200)}`);
  }

  const data = (await res.json()) as {
    candidates?: Array<{
      content?: { parts?: Array<{ text?: string }> };
    }>;
  };
  const text = data.candidates?.[0]?.content?.parts
    ?.map((p) => p.text ?? "")
    .join("")
    .trim();

  if (!text) {
    throw new Error("Gemini returned an empty response");
  }
  return text;
}

async function callOpenAI({
  systemPrompt,
  userPrompt,
  temperature = 0.45,
  maxTokens = 220,
}: LLMCallParams): Promise<string> {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error("OPENAI_API_KEY is not configured");
  }
  const model = process.env.OPENAI_MODEL?.trim() || "gpt-4o-mini";

  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      temperature,
      max_tokens: maxTokens,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
    }),
    signal: AbortSignal.timeout(12000),
  });

  if (!res.ok) {
    const errBody = await res.text().catch(() => "");
    throw new Error(`OpenAI API error (${res.status}): ${errBody.slice(0, 200)}`);
  }

  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const text = data.choices?.[0]?.message?.content?.trim();
  if (!text) {
    throw new Error("OpenAI returned an empty response");
  }
  return text;
}

/**
 * Call the configured LLM provider. Returns null if no key is set or if the provider fails,
 * allowing the route handler to fall back cleanly to deterministic coaching.
 */
export async function generateCoachText(
  params: LLMCallParams
): Promise<LLMCallResult | null> {
  const provider = resolveProvider();
  if (provider === "fallback") return null;

  try {
    if (provider === "gemini") {
      const text = await callGemini(params);
      return { text, provider: "gemini" };
    }
    const text = await callOpenAI(params);
    return { text, provider: "openai" };
  } catch (err) {
    console.warn(`[llmClient] ${provider} failed, using fallback:`, err);
    return null;
  }
}
