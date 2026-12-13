import { initializeDb } from '@dripl/db';

export async function resolveOwnedCanvasId(
  canvasId: string,
  userId: string
): Promise<string | null> {
  const client = await initializeDb();
  const file = await client.file.findFirst({
    where: { id: canvasId, userId },
    select: { id: true },
  });
  return file?.id ?? null;
}
