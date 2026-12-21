import { google } from 'googleapis';
import { z } from 'zod';
const FIREBASE_MESSAGING = 'https://www.googleapis.com/auth/firebase.messaging';
/**
 * Firebase Cloud Messaging v1 (fcm.projects.messages.send). Sending a
 * message is an external_send operation gated behind confirmation.
 */
export const firebaseMessagingModule = {
    id: 'firebase:messaging',
    category: 'firebase',
    displayName: 'Firebase Cloud Messaging',
    mode: 'hybrid',
    requiredScopes: [FIREBASE_MESSAGING],
    tools: [
        {
            name: 'google_firebase_send_message',
            service: 'firebase_messaging',
            title: 'Send FCM Message',
            description: 'Send a Firebase Cloud Messaging notification to a device token, topic or condition. External send; requires explicit confirmation.',
            inputSchema: z
                .object({
                project: z.string().min(1).describe('Firebase project id or number'),
                token: z.string().min(32).max(512).optional().describe('Device registration token'),
                topic: z.string().min(1).max(120).optional().describe('Topic name, e.g. news_alerts'),
                condition: z.string().min(1).max(512).optional().describe("Target condition, e.g. \"'news' in topics && 'sports' in topics\""),
                title: z.string().min(1).max(200),
                body: z.string().min(1).max(1024),
                data: z.record(z.string(), z.string()).optional().describe('Optional string key/value data payload'),
            })
                .refine((input) => [input.token, input.topic, input.condition].filter(Boolean).length === 1, { message: 'Provide exactly one of: token, topic or condition.' }),
            requiredScopes: [FIREBASE_MESSAGING],
            riskLevel: 'external_send',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([FIREBASE_MESSAGING]);
                const fcm = google.fcm({ version: 'v1', auth: auth });
                const message = {
                    notification: { title: input.title, body: input.body },
                };
                if (input.token) {
                    message.token = input.token;
                }
                else if (input.topic) {
                    message.topic = input.topic;
                }
                else if (input.condition) {
                    message.condition = input.condition;
                }
                if (input.data) {
                    message.data = input.data;
                }
                const res = await fcm.projects.messages.send({
                    parent: `projects/${input.project}`,
                    requestBody: { message },
                }, { signal: ctx.abortSignal });
                return { message_id: res.data.name ?? undefined, target: input.token ? 'token' : input.topic ? 'topic' : 'condition' };
            },
        },
    ],
};
//# sourceMappingURL=messaging.js.map