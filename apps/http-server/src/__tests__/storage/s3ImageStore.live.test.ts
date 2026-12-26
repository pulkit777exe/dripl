import { describe, expect, it } from 'vitest';
import { createS3ImageStore } from '../../storage/s3ImageStore';

const RUN_LIVE = process.env.RUN_S3_INTEGRATION === 'true';

const describeLive = RUN_LIVE ? describe : describe.skip;

describeLive('s3 image store — live S3-compatible bucket', () => {
  it('uploads, fetches and deletes an image', async () => {
    const bucket = process.env.IMAGE_S3_BUCKET;
    const region = process.env.IMAGE_S3_REGION ?? 'us-east-1';
    const endpoint = process.env.IMAGE_S3_ENDPOINT;
    const accessKeyId = process.env.IMAGE_S3_ACCESS_KEY_ID;
    const secretAccessKey = process.env.IMAGE_S3_SECRET_ACCESS_KEY;
    if (!bucket || !accessKeyId || !secretAccessKey) {
      throw new Error(
        'RUN_S3_INTEGRATION requires IMAGE_S3_BUCKET, IMAGE_S3_ACCESS_KEY_ID and IMAGE_S3_SECRET_ACCESS_KEY'
      );
    }

    const store = createS3ImageStore({
      bucket,
      region,
      endpoint: endpoint ?? `https://s3.${region}.amazonaws.com`,
      forcePathStyle: endpoint ? process.env.IMAGE_S3_PATH_STYLE !== 'false' : false,
      credentials: () => ({ accessKeyId, secretAccessKey }),
    });

    const key = `${crypto.randomUUID()}.png`;
    const png = Buffer.from([
      137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0,
      0, 0, 31, 21, 196, 137, 0, 0, 0, 10, 73, 68, 65, 84, 120, 156, 99, 0, 1, 0, 0, 5, 0, 1, 13,
      10, 45, 180, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
    ]);

    try {
      await store.put(key, png, 'image/png');
      const fetched = await store.get(key);
      expect(fetched?.equals(png)).toBe(true);
    } finally {
      await store.delete(key);
    }
    expect(await store.get(key)).toBeNull();
  });
});
