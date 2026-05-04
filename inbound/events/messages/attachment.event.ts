import {
  ChannelInboundEventContext,
  MessageInboundEvent,
} from '@hexabot-ai/api';
import {
  IncomingMessageType,
  Payload,
  PayloadType,
  StdIncomingMessage,
} from '@hexabot-ai/types';

import { Telegram } from '../../../types';
import { TELEGRAM_CHANNEL_NAME } from '../../../settings.schema';

export class TelegramAttachmentMessageInboundEvent extends MessageInboundEvent<
  typeof TELEGRAM_CHANNEL_NAME,
  Telegram.IncomingPayload,
  Telegram.ChannelAttrs
> {
  constructor(
    context: ChannelInboundEventContext<
      typeof TELEGRAM_CHANNEL_NAME,
      Telegram.IncomingPayload,
      Telegram.ChannelAttrs
    >,
    private readonly attachments: Telegram.RemoteAttachment[],
    private readonly serializedText: string,
  ) {
    super(context);
  }

  getRemoteAttachments(): Telegram.RemoteAttachment[] {
    return this.attachments;
  }

  override getMessageType(): IncomingMessageType {
    return IncomingMessageType.attachment;
  }

  override getPayload(): Payload | string | undefined {
    const attachment = this.attachments[0];

    if (!attachment) {
      return undefined;
    }

    return {
      type: PayloadType.attachment,
      attachment: {
        type: attachment.fileType,
        payload: {
          id: attachment.fileId,
        },
      },
    };
  }

  override toStdIncomingMessage(): StdIncomingMessage {
    return {
      type: IncomingMessageType.attachment,
      data: {
        serializedText: this.serializedText,
        attachment: this.attachments.map((attachment) => ({
          type: attachment.fileType,
          payload: {
            id: attachment.fileId,
          },
        })),
      },
    };
  }
}

export default TelegramAttachmentMessageInboundEvent;
