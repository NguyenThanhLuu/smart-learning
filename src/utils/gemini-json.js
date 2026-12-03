import { ApiError } from './api-error.js';
import { requestGeminiContent } from './gemini-request.js';

export async function generateGeminiJson({ prompt, schema, signal, operation, maxOutputTokens = 500, temperature = 0.35, invalidResponseMessage = 'AI returned an invalid answer. Please try again.' }) {
  const { response, model } = await requestGeminiContent({
    body: {
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: {
        temperature,
        maxOutputTokens,
        responseMimeType: 'application/json',
        responseSchema: schema,
      },
    },
    signal,
    timeoutMs: 35_000,
    operation,
    notConfiguredMessage: 'AI is not configured.',
    unavailableMessage: 'AI is temporarily unavailable. Please try again.',
  });

  let payload;
  try {
    const result = await response.json();
    if (result.candidates?.[0]?.finishReason !== 'STOP') throw new Error('Incomplete response');
    payload = JSON.parse(result.candidates[0].content.parts
      .filter((part) => !part.thought)
      .map((part) => part.text || '')
      .join(''));
    if (!payload || typeof payload !== 'object') throw new Error('Invalid response');
    const usage = result.usageMetadata;
    if (usage) console.info('Gemini token usage', {
      operation,
      model,
      inputTokens: usage.promptTokenCount || 0,
      outputTokens: usage.candidatesTokenCount || 0,
    });
  } catch {
    throw new ApiError(502, invalidResponseMessage);
  }
  return payload;
}
