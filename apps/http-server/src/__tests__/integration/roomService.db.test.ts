import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { db, initializeDb } from '@dripl/db';
import { RoomService } from '../../services/roomService';

const run = process.env.RUN_DB_INTEGRATION === 'true';
const describeIntegration = run ? describe : describe.skip;

async function seedUser(label: string): Promise<string> {
  const id = randomUUID();
  await db.user.create({
    data: { id, email: `dripl-room-${label}-${id}@example.test`, emailVerified: true, name: label },
  });
  return id;
}

async function seedRoom(ownerId: string, slug: string): Promise<string> {
  const room = await RoomService.createRoom({ userId: ownerId, name: slug });
  if (room.kind !== 'ok') throw new Error(`fixture room was not created: ${room.kind}`);
  const id = (room.room as { id: string }).id;
  await db.canvasRoom.update({ where: { id }, data: { slug } });
  return id;
}

describeIntegration('RoomService authorisation with PostgreSQL', () => {
  let ownerId = '';
  let memberId = '';
  let strangerId = '';
  let ownedRoomId = '';
  let memberRoomId = '';

  beforeAll(async () => {
    await initializeDb();
    ownerId = await seedUser('owner');
    memberId = await seedUser('member');
    strangerId = await seedUser('stranger');
    ownedRoomId = await seedRoom(ownerId, `owned-${randomUUID()}`);
    memberRoomId = await seedRoom(memberId, `member-${randomUUID()}`);
  });

  afterAll(async () => {
    const accounts = [ownerId, memberId, strangerId];
    await db.shareLink.deleteMany({
      where: { OR: [{ room: { ownerId: { in: accounts } } }, { createdById: { in: accounts } }] },
    });
    await db.canvasRoomMember.deleteMany({
      where: { OR: [{ room: { ownerId: { in: accounts } } }, { userId: { in: accounts } }] },
    });
    await db.canvasRoom.deleteMany({ where: { ownerId: { in: accounts } } });
    await db.user.deleteMany({ where: { id: { in: accounts } } });
    await db.$disconnect();
  });

  it('lists the caller’s own rooms and the rooms it has been added to, and no others', async () => {
    await RoomService.addMember({
      userId: ownerId,
      slug: await slugOf(ownedRoomId),
      memberUserId: memberId,
      role: 'EDITOR',
    });

    const asOwner = await RoomService.listRooms(ownerId);
    const asMember = await RoomService.listRooms(memberId);
    const asStranger = await RoomService.listRooms(strangerId);

    expect(asOwner.map(roomId)).toContain(ownedRoomId);
    expect(asMember.map(roomId).sort()).toEqual([ownedRoomId, memberRoomId].sort());
    expect(asStranger).toEqual([]);
  });

  it('does not return a room through a membership row belonging to another room', async () => {
    const rooms = await RoomService.listRooms(memberId);

    expect(rooms.map(roomId)).not.toContain(memberRoomId + '-nonexistent');
    expect(rooms).toHaveLength(2);
  });

  it('admits the owner, a member, and refuses a stranger on a private room', async () => {
    const slug = await slugOf(ownedRoomId);

    const asOwner = await RoomService.getRoom({ userId: ownerId, slug });
    const asMember = await RoomService.getRoom({ userId: memberId, slug });
    const asStranger = await RoomService.getRoom({ userId: strangerId, slug });

    expect(asOwner.kind).toBe('ok');
    expect(asMember.kind).toBe('ok');
    expect(asStranger.kind).toBe('forbidden');
  });

  it('reads member roles back with their DB enum intact', async () => {
    const result = await RoomService.getRoom({
      userId: ownerId,
      slug: await slugOf(ownedRoomId),
    });

    expect(result.kind).toBe('ok');
    const members = (result as { room: { members: Array<{ userId: string; role: string }> } }).room
      .members;
    expect(members).toEqual([expect.objectContaining({ userId: memberId, role: 'EDITOR' })]);
  });

  it('deletes only for the owner, and removes the membership rows with the room', async () => {
    const roomId = await seedRoom(ownerId, `doomed-${randomUUID()}`);
    await RoomService.addMember({
      userId: ownerId,
      slug: await slugOf(roomId),
      memberUserId: memberId,
      role: 'VIEWER',
    });

    const asStranger = await RoomService.deleteRoom({
      userId: strangerId,
      slug: await slugOf(roomId),
    });
    expect(asStranger).toEqual({ kind: 'not_found' });
    expect(await db.canvasRoom.findUnique({ where: { id: roomId } })).not.toBeNull();

    const asOwner = await RoomService.deleteRoom({ userId: ownerId, slug: await slugOf(roomId) });
    expect(asOwner).toEqual({ kind: 'ok' });
    expect(await db.canvasRoom.findUnique({ where: { id: roomId } })).toBeNull();
    expect(await db.canvasRoomMember.count({ where: { roomId } })).toBe(0);
  });

  it('lets exactly one of two concurrent saves from the same fence win', async () => {
    const roomId = await seedRoom(ownerId, `race-${randomUUID()}`);
    const slug = await slugOf(roomId);
    const before = await db.canvasRoom.findUniqueOrThrow({ where: { id: roomId } });

    const [first, second] = await Promise.all([
      RoomService.updateRoom({
        userId: ownerId,
        slug,
        name: 'Winner A',
        expectedUpdatedAt: before.updatedAt,
      }),
      RoomService.updateRoom({
        userId: ownerId,
        slug,
        name: 'Winner B',
        expectedUpdatedAt: before.updatedAt,
      }),
    ]);

    const outcomes = [first.kind, second.kind].sort();
    expect(outcomes).toEqual(['conflict', 'ok']);
    const after = await db.canvasRoom.findUniqueOrThrow({ where: { id: roomId } });
    expect(['Winner A', 'Winner B']).toContain(after.name);

    await db.canvasRoom.deleteMany({ where: { id: roomId } });
  });

  it('refuses an update from a non-owner and leaves the row untouched', async () => {
    const slug = await slugOf(memberRoomId);
    const before = await db.canvasRoom.findUniqueOrThrow({ where: { id: memberRoomId } });

    const result = await RoomService.updateRoom({
      userId: strangerId,
      slug,
      name: 'Hijacked',
      expectedUpdatedAt: before.updatedAt,
    });

    expect(result.kind).toBe('forbidden');
    const after = await db.canvasRoom.findUniqueOrThrow({ where: { id: memberRoomId } });
    expect(after.name).toBe(before.name);
  });

  it('counts only the rooms created inside the rolling 24-hour window', async () => {
    const roomId = await seedRoom(strangerId, `window-${randomUUID()}`);

    await db.canvasRoom.update({
      where: { id: roomId },
      data: { createdAt: new Date(Date.now() - 23 * 60 * 60 * 1000) },
    });
    const recent = await countRoomsInWindow(strangerId);
    expect(recent).toBeGreaterThanOrEqual(1);

    await db.canvasRoom.update({
      where: { id: roomId },
      data: { createdAt: new Date(Date.now() - 25 * 60 * 60 * 1000) },
    });
    const stale = await countRoomsInWindow(strangerId);
    expect(stale).toBe(recent - 1);

    await db.canvasRoom.deleteMany({ where: { id: roomId } });
  });

  it('refuses the eleventh room in the window', async () => {
    const roomId = await seedRoom(strangerId, `quota-${randomUUID()}`);
    const now = new Date();
    await db.canvasRoom.update({ where: { id: roomId }, data: { createdAt: now } });

    const roomCount = await countRoomsInWindow(strangerId);
    const filler: string[] = [];
    for (let index = roomCount; index < 10; index += 1) {
      filler.push(await seedRoom(strangerId, `filler-${randomUUID()}`));
    }
    expect(await countRoomsInWindow(strangerId)).toBe(10);

    const refused = await RoomService.createRoom({ userId: strangerId, name: 'One too many' });
    expect(refused).toEqual({ kind: 'rate_limited' });

    await db.canvasRoom.deleteMany({ where: { id: { in: [roomId, ...filler] } } });
  });

  it('refuses an elapsed share link and serves a live one', async () => {
    const live = await createLink(ownerId, 1);
    const elapsed = await createLink(ownerId, 1);
    await db.shareLink.update({
      where: { id: elapsed.id },
      data: { expiresAt: new Date(Date.now() - 1_000) },
    });

    const liveResult = await RoomService.getShareLink(live.token);
    const elapsedResult = await RoomService.getShareLink(elapsed.token);

    expect(liveResult.kind).toBe('ok');
    expect(elapsedResult.kind).toBe('expired');

    await db.shareLink.deleteMany({ where: { id: { in: [live.id, elapsed.id] } } });
  });

  it('refuses to share a room the caller does not own', async () => {
    const before = await db.shareLink.count({ where: { roomId: memberRoomId } });

    const result = await RoomService.shareRoom({
      userId: strangerId,
      slug: await slugOf(memberRoomId),
      permission: 'view',
      expiresInHours: 1,
    });

    expect(result.kind).toBe('forbidden');
    expect(await db.shareLink.count({ where: { roomId: memberRoomId } })).toBe(before);
  });

  async function slugOf(id: string): Promise<string> {
    const row = await db.canvasRoom.findUniqueOrThrow({ where: { id }, select: { slug: true } });
    return row.slug;
  }

  function roomId(room: unknown): string {
    return (room as { id: string }).id;
  }
});

async function countRoomsInWindow(userId: string): Promise<number> {
  return db.canvasRoom.count({
    where: { ownerId: userId, createdAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) } },
  });
}

async function createLink(
  userId: string,
  expiresInHours: number
): Promise<{ id: string; token: string }> {
  const slug = `linkable-${randomUUID()}`;
  const roomId = await seedRoom(userId, slug);
  const result = await RoomService.shareRoom({
    userId,
    slug,
    permission: 'view',
    expiresInHours,
  });
  if (result.kind !== 'ok') throw new Error(`fixture link was not issued: ${result.kind}`);
  const row = await db.shareLink.findUniqueOrThrow({ where: { token: result.token } });
  expect(row.roomId).toBe(roomId);
  return { id: row.id, token: result.token };
}
