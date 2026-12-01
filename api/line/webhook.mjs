import { createWebhookHandler } from "../_lib/webhookRoute.mjs";
import { createFirestoreStore } from "../_lib/store.mjs";
import { adminDb } from "../_lib/firebaseAdmin.mjs";
import { createAiParser, createAiQuestion } from "../_lib/ai.mjs";
import { config } from "../_lib/config.mjs";

export async function POST(request) {
    const { apiKey, model, imageModel } = config.gemini();
    const ai = apiKey ? createAiParser({ apiKey, model, imageModel }) : null;
    const ask = apiKey ? createAiQuestion({ apiKey, model }) : null;
    const handle = createWebhookHandler({
        channelSecret: config.lineChannelSecret(),
        accessToken: config.lineAccessToken(),
        store: createFirestoreStore(adminDb()),
        limits: config.limits(),
        ai,
        ask,
    });
    return handle(request);
}
