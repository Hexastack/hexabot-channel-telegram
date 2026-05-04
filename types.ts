import { FileType } from '@hexabot-ai/types';
import { z } from 'zod';

import { TELEGRAM_CHANNEL_NAME } from './settings.schema';

const idSchema = z.union([z.string(), z.number()]).transform(String);

export namespace Telegram {
  export const QUICK_REPLY_CALLBACK_PREFIX = 'hexabot:qr:';
  export const POSTBACK_CALLBACK_PREFIX = 'hexabot:pb:';

  export type ChannelAttrs = SubscriberChannelDict[typeof TELEGRAM_CHANNEL_NAME];

  export const userSchema = z.looseObject({
    id: idSchema,
    is_bot: z.boolean().default(false),
    first_name: z.string().optional(),
    last_name: z.string().optional(),
    username: z.string().optional(),
    language_code: z.string().optional(),
  });

  export type User = z.infer<typeof userSchema>;

  export const chatSchema = z.looseObject({
    id: idSchema,
    type: z.string(),
    title: z.string().optional(),
    username: z.string().optional(),
    first_name: z.string().optional(),
    last_name: z.string().optional(),
  });

  export type Chat = z.infer<typeof chatSchema>;

  const fileObjectSchema = z.looseObject({
    file_id: z.string(),
    file_unique_id: z.string().optional(),
    file_name: z.string().optional(),
    mime_type: z.string().optional(),
    file_size: z.number().optional(),
  });

  export const photoSizeSchema = z.looseObject({
    file_id: z.string(),
    file_unique_id: z.string().optional(),
    width: z.number().optional(),
    height: z.number().optional(),
    file_size: z.number().optional(),
  });

  export type PhotoSize = z.infer<typeof photoSizeSchema>;

  export const locationSchema = z.looseObject({
    longitude: z.number(),
    latitude: z.number(),
  });

  export type Location = z.infer<typeof locationSchema>;

  export const messageSchema = z.looseObject({
    message_id: idSchema,
    message_thread_id: z.number().optional(),
    date: z.number().optional(),
    from: userSchema.optional(),
    chat: chatSchema,
    text: z.string().optional(),
    caption: z.string().optional(),
    location: locationSchema.optional(),
    photo: z.array(photoSizeSchema).optional(),
    document: fileObjectSchema.optional(),
    audio: fileObjectSchema.optional(),
    video: fileObjectSchema.optional(),
    voice: fileObjectSchema.optional(),
    animation: fileObjectSchema.optional(),
    sticker: fileObjectSchema.optional(),
    video_note: fileObjectSchema.optional(),
  });

  export type Message = z.infer<typeof messageSchema>;

  export const callbackQuerySchema = z.looseObject({
    id: z.string(),
    from: userSchema,
    message: messageSchema.optional(),
    data: z.string().optional(),
  });

  export type CallbackQuery = z.infer<typeof callbackQuerySchema>;

  export const updateSchema = z.looseObject({
    update_id: idSchema,
    message: messageSchema.optional(),
    callback_query: callbackQuerySchema.optional(),
  });

  export type Update = z.infer<typeof updateSchema>;

  export type RemoteAttachmentKind =
    | 'photo'
    | 'document'
    | 'audio'
    | 'video'
    | 'voice'
    | 'animation'
    | 'sticker'
    | 'video_note';

  export type RemoteAttachment = {
    kind: RemoteAttachmentKind;
    fileId: string;
    fileUniqueId?: string;
    fileName?: string;
    mimeType?: string;
    fileSize?: number;
    fileType: FileType;
    caption?: string;
  };

  export const messagePayloadSchema = z.looseObject({
    kind: z.literal('message'),
    updateId: z.string(),
    message: messageSchema,
    text: z.string().optional(),
  });

  export type MessagePayload = z.infer<typeof messagePayloadSchema>;

  export const callbackPayloadSchema = z.looseObject({
    kind: z.literal('callback_query'),
    updateId: z.string(),
    callbackQuery: callbackQuerySchema,
  });

  export type CallbackPayload = z.infer<typeof callbackPayloadSchema>;

  export const incomingPayloadSchema = z.discriminatedUnion('kind', [
    messagePayloadSchema,
    callbackPayloadSchema,
  ]);

  export type IncomingPayload = z.infer<typeof incomingPayloadSchema>;

  export type InlineKeyboardButton =
    | {
        text: string;
        callback_data: string;
      }
    | {
        text: string;
        url: string;
      };

  export type InlineKeyboardMarkup = {
    inline_keyboard: InlineKeyboardButton[][];
  };

  export type OutboundRequest = {
    method:
      | 'sendMessage'
      | 'sendPhoto'
      | 'sendAudio'
      | 'sendVideo'
      | 'sendDocument';
    payload: Record<string, unknown>;
  };

  export type BotApiResponse<T> = {
    ok: boolean;
    result?: T;
    description?: string;
    error_code?: number;
  };

  export type SendMessageResult = {
    message_id?: string | number;
  };

  export type BotFile = {
    file_id: string;
    file_unique_id?: string;
    file_size?: number;
    file_path?: string;
  };

  export type WebhookInfo = {
    url: string;
    has_custom_certificate?: boolean;
    pending_update_count?: number;
    last_error_date?: number;
    last_error_message?: string;
    max_connections?: number;
    allowed_updates?: string[];
  };
}

