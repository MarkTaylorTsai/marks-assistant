// Thin wrapper around the LINE Messaging API client: lazy creation, retries
// on 429/5xx, and text truncation to LINE's 5000-character limit.

import { messagingApi } from '@line/bot-sdk';
import { truncate } from './format.js';

let client = null;

function getClient() {
  if (client) return client;
  const channelAccessToken = process.env.LINE_CHANNEL_ACCESS_TOKEN;
  if (!channelAccessToken) throw new Error('LINE_CHANNEL_ACCESS_TOKEN is not set');
  client = new messagingApi.MessagingApiClient({ channelAccessToken });
  return client;
}

async function withRetry(apiCall, maxRetries = 3, baseDelay = 500) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await apiCall();
    } catch (error) {
      // HTTPFetchError (bot-sdk v9+) carries the HTTP status and raw body.
      const status = error.status ?? error.statusCode;
      const retryable = status === 429 || status >= 500;
      if (!retryable || attempt >= maxRetries) {
        const details = error.body;
        console.error('❌ LINE API call failed:', { status, message: error.message, details });
        throw error;
      }
      const delay = baseDelay * 2 ** (attempt - 1);
      console.warn(`⚠️ LINE API call failed (attempt ${attempt}/${maxRetries}), retrying in ${delay}ms`);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}

function toMessages(messages) {
  const list = Array.isArray(messages) ? messages : [messages];
  return list.map((message) =>
    typeof message === 'string' ? { type: 'text', text: truncate(message) } : message
  );
}

async function reply(replyToken, messages) {
  return withRetry(() => getClient().replyMessage({ replyToken, messages: toMessages(messages) }));
}

async function push(userId, messages) {
  return withRetry(() => getClient().pushMessage({ to: userId, messages: toMessages(messages) }));
}

export { reply, push, withRetry };
export default { reply, push, withRetry };
