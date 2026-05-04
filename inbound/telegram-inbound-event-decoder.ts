import {
  ChannelInboundEvent,
  ChannelInboundEventContext,
  ChannelInboundEventDecoder,
  SyntheticMessageInboundEvent,
} from '@hexabot-ai/api';
import {
  FileType,
  IncomingMessageType,
  StdIncomingMessage,
} from '@hexabot-ai/types';
import { Injectable, Type } from '@nestjs/common';

import { TELEGRAM_CHANNEL_NAME } from '../settings.schema';
import { Telegram } from '../types';

import TelegramAttachmentMessageInboundEvent from './events/messages/attachment.event';

export class TelegramInboundEventDecoder implements
    ChannelInboundEventDecoder<
      typeof TELEGRAM_CHANNEL_NAME,
      ChannelInboundEvent<
        typeof TELEGRAM_CHANNEL_NAME,
        Telegram.IncomingPayload,
        Telegram.ChannelAttrs
      >,
      Telegram.ChannelAttrs
    >
{
  readonly channel: typeof TELEGRAM_CHANNEL_NAME;

  constructor(channel: typeof TELEGRAM_CHANNEL_NAME) {
    this.channel = channel;
  }

  createEvents(
    raw: unknown,
    channelAttrs: Telegram.ChannelAttrs,
  ): Array<
    ChannelInboundEvent<typeof TELEGRAM_CHANNEL_NAME, Telegram.IncomingPayload>
  > {
    const payload = Telegram.incomingPayloadSchema.parse(raw);

    if (payload.kind === 'callback_query') {
      const event = this.createCallbackEvent(payload, channelAttrs);

      return event ? [event] : [];
    }

    return this.createMessageEvents(payload, channelAttrs);
  }

  private createMessageEvents(
    payload: Telegram.MessagePayload,
    channelAttrs: Telegram.ChannelAttrs,
  ): Array<
    ChannelInboundEvent<typeof TELEGRAM_CHANNEL_NAME, Telegram.IncomingPayload>
  > {
    const message = payload.message;
    const context = this.createMessageContext(payload, channelAttrs);
    const text = payload.text?.trim() ?? '';

    if (text) {
      return [
        new SyntheticMessageInboundEvent(
          context,
          {
            type: IncomingMessageType.text,
            data: {
              text,
            },
          },
          IncomingMessageType.text,
        ),
      ];
    }

    if (message.location) {
      return [
        new SyntheticMessageInboundEvent(
          context,
          {
            type: IncomingMessageType.location,
            data: {
              coordinates: {
                lat: message.location.latitude,
                lon: message.location.longitude,
              },
            },
          },
          IncomingMessageType.location,
        ),
      ];
    }

    const attachments = this.getMessageAttachments(message);

    if (attachments.length > 0) {
      return [
        new TelegramAttachmentMessageInboundEvent(
          context,
          attachments,
          this.serializeAttachments(message, attachments),
        ),
      ];
    }

    return [];
  }

  private createCallbackEvent(
    payload: Telegram.CallbackPayload,
    channelAttrs: Telegram.ChannelAttrs,
  ): ChannelInboundEvent<
    typeof TELEGRAM_CHANNEL_NAME,
    Telegram.IncomingPayload
  > | null {
    const data = payload.callbackQuery.data?.trim();

    if (!data) {
      return null;
    }

    const component = this.parseCallbackData(data);
    const message: StdIncomingMessage =
      component.kind === 'quickReply'
        ? {
            type: IncomingMessageType.quickReply,
            data: {
              text: component.payload,
              payload: component.payload,
            },
          }
        : {
            type: IncomingMessageType.postback,
            data: {
              text: component.payload,
              payload: component.payload,
            },
          };

    return new SyntheticMessageInboundEvent(
      this.createCallbackContext(payload, channelAttrs),
      message,
      message.type,
    );
  }

  private createMessageContext(
    payload: Telegram.MessagePayload,
    channelAttrs: Telegram.ChannelAttrs,
  ): ChannelInboundEventContext<
    typeof TELEGRAM_CHANNEL_NAME,
    Telegram.IncomingPayload,
    Telegram.ChannelAttrs
  > {
    const message = payload.message;

    return new ChannelInboundEventContext(
      this.channel,
      payload,
      channelAttrs,
      this.getOccurredAt(message.date),
      `${payload.updateId}:${message.message_id}`,
      message.chat.id,
      channelAttrs.botId ?? channelAttrs.botUsername ?? null,
    );
  }

  private createCallbackContext(
    payload: Telegram.CallbackPayload,
    channelAttrs: Telegram.ChannelAttrs,
  ): ChannelInboundEventContext<
    typeof TELEGRAM_CHANNEL_NAME,
    Telegram.IncomingPayload,
    Telegram.ChannelAttrs
  > {
    const message = payload.callbackQuery.message;

    return new ChannelInboundEventContext(
      this.channel,
      payload,
      channelAttrs,
      this.getOccurredAt(message?.date),
      `${payload.updateId}:callback:${payload.callbackQuery.id}`,
      channelAttrs.chatId,
      channelAttrs.botId ?? channelAttrs.botUsername ?? null,
    );
  }

  private parseCallbackData(data: string): {
    kind: 'quickReply' | 'postback';
    payload: string;
  } {
    if (data.startsWith(Telegram.QUICK_REPLY_CALLBACK_PREFIX)) {
      return {
        kind: 'quickReply',
        payload: data.slice(Telegram.QUICK_REPLY_CALLBACK_PREFIX.length),
      };
    }

    if (data.startsWith(Telegram.POSTBACK_CALLBACK_PREFIX)) {
      return {
        kind: 'postback',
        payload: data.slice(Telegram.POSTBACK_CALLBACK_PREFIX.length),
      };
    }

    return {
      kind: 'postback',
      payload: data,
    };
  }

  private getMessageAttachments(
    message: Telegram.Message,
  ): Telegram.RemoteAttachment[] {
    const caption = message.caption?.trim() || undefined;

    if (message.photo?.length) {
      const photo = [...message.photo].sort(
        (left, right) => (right.file_size ?? 0) - (left.file_size ?? 0),
      )[0];

      return [
        {
          kind: 'photo',
          fileId: photo.file_id,
          fileUniqueId: photo.file_unique_id,
          fileSize: photo.file_size,
          fileType: FileType.image,
          caption,
        },
      ];
    }

    const file = this.getSingleFileAttachment(message);

    return file ? [file] : [];
  }

  private getSingleFileAttachment(
    message: Telegram.Message,
  ): Telegram.RemoteAttachment | null {
    const caption = message.caption?.trim() || undefined;

    if (message.document) {
      return this.toRemoteAttachment('document', message.document, FileType.file, caption);
    }

    if (message.audio) {
      return this.toRemoteAttachment('audio', message.audio, FileType.audio, caption);
    }

    if (message.video) {
      return this.toRemoteAttachment('video', message.video, FileType.video, caption);
    }

    if (message.voice) {
      return this.toRemoteAttachment('voice', message.voice, FileType.audio, caption);
    }

    if (message.animation) {
      return this.toRemoteAttachment('animation', message.animation, FileType.video, caption);
    }

    if (message.sticker) {
      return this.toRemoteAttachment('sticker', message.sticker, FileType.image, caption);
    }

    if (message.video_note) {
      return this.toRemoteAttachment('video_note', message.video_note, FileType.video, caption);
    }

    return null;
  }

  private toRemoteAttachment(
    kind: Telegram.RemoteAttachmentKind,
    file: {
      file_id: string;
      file_unique_id?: string;
      file_name?: string;
      mime_type?: string;
      file_size?: number;
    },
    fileType: FileType,
    caption?: string,
  ): Telegram.RemoteAttachment {
    return {
      kind,
      fileId: file.file_id,
      fileUniqueId: file.file_unique_id,
      fileName: file.file_name,
      mimeType: file.mime_type,
      fileSize: file.file_size,
      fileType,
      caption,
    };
  }

  private serializeAttachments(
    message: Telegram.Message,
    attachments: Telegram.RemoteAttachment[],
  ): string {
    const caption = message.caption?.trim();

    if (caption) {
      return caption;
    }

    return attachments
      .map((attachment) => attachment.fileName || attachment.kind)
      .join(', ');
  }

  private getOccurredAt(timestamp: number | undefined): Date {
    if (typeof timestamp === 'number') {
      const date = new Date(timestamp * 1000);

      if (!Number.isNaN(date.getTime())) {
        return date;
      }
    }

    return new Date();
  }
}

export function createTelegramInboundEventDecoder(
  channelName: string,
): Type<TelegramInboundEventDecoder> {
  @Injectable()
  class BoundTelegramInboundEventDecoder extends TelegramInboundEventDecoder {
    constructor() {
      super(channelName as typeof TELEGRAM_CHANNEL_NAME);
    }
  }

  return BoundTelegramInboundEventDecoder;
}

export default TelegramInboundEventDecoder;
