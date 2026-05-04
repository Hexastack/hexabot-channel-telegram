import { describe, expect, it, jest } from '@jest/globals';

import TelegramChannelHandler from '../index.channel';

describe('Telegram channel handler', () => {
  it('accepts valid webhook secret headers', async () => {
    const handler = createHandler({ secret: 'expected-secret' });

    await expect(
      handler.verifySignature(
        {
          headers: {
            'x-telegram-bot-api-secret-token': 'expected-secret',
          },
        },
        {},
        source(),
      ),
    ).resolves.toBeUndefined();
  });

  it('rejects invalid webhook secret headers', async () => {
    const handler = createHandler({ secret: 'expected-secret' });

    await expect(
      handler.verifySignature(
        {
          headers: {
            'x-telegram-bot-api-secret-token': 'wrong-secret',
          },
        },
        {},
        source(),
      ),
    ).rejects.toThrow('Invalid Telegram webhook secret token');
  });

  it('reports unhealthy active sources with missing credential values', async () => {
    const handler = createHandler({ secret: '' });
    const health = await handler.getIntegrationHealth({
      sources: [source()],
      defaultHealth: { status: 'healthy' },
    } as any);

    expect(health).toMatchObject({
      status: 'unhealthy',
      reason: 'telegram.missing_required_settings',
      details: {
        activeSources: 1,
        missingRequiredSettings: 1,
      },
    });
  });
});

function createHandler(values: { bot?: string; secret?: string }) {
  const handler = new TelegramChannelHandler() as any;

  handler.credentialService = {
    findOneValue: jest.fn(async (id: string) => {
      if (id === 'bot-token-credential') {
        return values.bot ?? '123:abc';
      }

      if (id === 'secret-credential') {
        return values.secret ?? 'expected-secret';
      }

      return '';
    }),
  };

  return handler;
}

function source() {
  return {
    id: 'source-id',
    channel: 'telegram',
    state: true,
    settings: {
      bot_token: 'bot-token-credential',
      webhook_secret_token: 'secret-credential',
    },
  } as any;
}
