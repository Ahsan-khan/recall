import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { config } from '../config';

const run = promisify(execFile);

export interface ThumbnailOptions {
  width: number;
  height: number;
}

/** Builds thumbnails with ffmpeg. No AI involved: it tiles three frames side by side. */
export class ThumbnailRenderer {
  constructor(private readonly options: ThumbnailOptions) {}

  async generate(clipId: string, frames: number[]): Promise<string> {
    const input = path.join(config.dataDir, 'clips', `${clipId}.mp4`);
    const output = path.join(config.dataDir, 'thumbs', `${clipId}.jpg`);
    const select = frames.map((seconds) => `eq(n,${Math.round(seconds * 25)})`).join('+');
    const filter = `select='${select}',scale=${this.options.width}:${this.options.height},tile=3x1`;
    await run('ffmpeg', ['-y', '-i', input, '-vf', filter, '-frames:v', '1', output]);
    return output;
  }
}

/** Posts short status lines to the crew's Slack channel. */
export const notifier = {
  async sendMessage({ message }: { message: string }): Promise<void> {
    if (!config.slackWebhook) return;
    await fetch(config.slackWebhook, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: message }),
    });
  },
};

/** Today's conditions at the default location, from the weather service, as one line. */
export async function describeConditions(): Promise<string> {
  if (!config.weatherUrl) return 'unknown';
  const response = await fetch(config.weatherUrl);
  const data = (await response.json()) as { summary: string; windKph: number; rainChance: number };
  return `${data.summary}, wind ${data.windKph} km/h, ${Math.round(data.rainChance * 100)}% chance of rain`;
}
