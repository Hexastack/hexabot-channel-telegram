import { TELEGRAM_CHANNEL_NAME } from './settings.schema';

declare global {
  interface SubscriberChannelDict {
    [TELEGRAM_CHANNEL_NAME]: {
      chatId: string;
      chatType: string;
      chatTitle?: string;
      messageThreadId?: number;
      fromId?: string;
      username?: string;
      firstName?: string;
      lastName?: string;
      languageCode?: string;
      botId?: string;
      botUsername?: string;
    };
  }
}

export {};

