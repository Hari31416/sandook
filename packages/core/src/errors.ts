import { SdkError } from '@sandook/sdk';

/** Makes every failure an `SdkError` with the right code. */
export async function guard<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof SdkError) throw error;
    const { name, inner } = (error ?? {}) as { name?: string; inner?: { name?: string } };
    if (name === 'QuotaExceededError' || inner?.name === 'QuotaExceededError') {
      throw new SdkError('quota', 'This device is out of storage space.');
    }
    console.error(error);
    throw new SdkError('internal');
  }
}
