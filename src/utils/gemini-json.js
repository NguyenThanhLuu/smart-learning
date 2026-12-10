import { requestGeminiContent } from './gemini-request.js';

export async function generateGeminiJson({ prompt, schema, signal, operation, maxOutputTokens = 500, temperature = 0.35, invalidResponseMessage = 'AI returned an invalid answer. Please try again.', validateResult }) {
  const { result: payload } = await requestGeminiContent({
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
    invalidResponseMessage,
    parseResponse: async (response, model) => {
      const result = await response.json();
      if (result.candidates?.[0]?.finishReason !== 'STOP') throw new Error('Incomplete response');
      const parsed = JSON.parse(result.candidates[0].content.parts
        .filter((part) => !part.thought)
        .map((part) => part.text || '')
        .join(''));
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Invalid response');
      for (const field of schema.required || []) {
        const value = parsed[field];
        const type = schema.properties?.[field]?.type;
        if (value === undefined || (type === 'STRING' && typeof value !== 'string')
          || (type === 'BOOLEAN' && typeof value !== 'boolean')
          || (type === 'ARRAY' && !Array.isArray(value))) {
          throw new Error('Incomplete response');
        }
      }
      if (validateResult && !validateResult(parsed)) throw new Error('Invalid response');
      const usage = result.usageMetadata;
      if (usage) console.info('Gemini token usage', {
        operation,
        model,
        inputTokens: usage.promptTokenCount || 0,
        outputTokens: usage.candidatesTokenCount || 0,
      });
      return parsed;
    },
  });
  return payload;
}
