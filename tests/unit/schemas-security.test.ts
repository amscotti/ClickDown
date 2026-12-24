import { describe, expect, test } from 'bun:test';
import { z } from 'zod';
import { profileUpdateSchema } from '../../src/schemas/auth';
import { updateBoardSchema, updateColumnSchema } from '../../src/schemas/boards';
import {
  bulkDeleteSchema,
  patchAssigneeSchema,
  patchDescriptionSchema,
  patchDueDateSchema,
} from '../../src/schemas/tasks';
import { joinTeamSchema, roleChangeSchema, updateTeamSchema } from '../../src/schemas/teams';
import { validateBody } from '../../src/utils/validation';

describe('joinTeamSchema', () => {
  test('parses a full invite URL into slug + token', () => {
    const result = joinTeamSchema.safeParse({
      teamSlug: 'http://localhost:3000/teams/engineering/join?token=abc123secret',
    });
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.teamSlug).toBe('engineering');
    expect(result.data.inviteToken).toBe('abc123secret');
  });

  test('accepts slug and inviteToken as separate fields', () => {
    const result = joinTeamSchema.safeParse({
      teamSlug: 'my-team',
      inviteToken: 'tok-xyz',
    });
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.teamSlug).toBe('my-team');
    expect(result.data.inviteToken).toBe('tok-xyz');
  });

  test('rejects slug without a token', () => {
    const result = joinTeamSchema.safeParse({ teamSlug: 'only-slug' });
    expect(result.success).toBe(false);
  });

  test('rejects empty input', () => {
    const result = joinTeamSchema.safeParse({});
    expect(result.success).toBe(false);
  });
});

describe('roleChangeSchema', () => {
  test('allows member/admin changes but rejects ownership changes', () => {
    expect(roleChangeSchema.safeParse({ role: 'member' }).success).toBe(true);
    expect(roleChangeSchema.safeParse({ role: 'admin' }).success).toBe(true);
    expect(roleChangeSchema.safeParse({ role: 'owner' }).success).toBe(false);
  });
});

describe('validateBody toast mode', () => {
  test('returns a no-swap error toast for inline-edit endpoints', () => {
    const res = validateBody({ title: 'x' }, z.object({ title: z.string().min(2) }), {
      toast: true,
    });
    expect(res).toBeInstanceOf(Response);
    if (!(res instanceof Response)) return;
    expect(res.status).toBe(400);
    expect(res.headers.get('HX-Reswap')).toBe('none');
    const trigger = res.headers.get('HX-Trigger') ?? '';
    expect(trigger).toContain('toast');
    expect(trigger).toContain('error');
  });

  test('default mode still returns inline HTML errors', async () => {
    const res = validateBody({ title: 'x' }, z.object({ title: z.string().min(2) }));
    expect(res).toBeInstanceOf(Response);
    if (!(res instanceof Response)) return;
    expect(res.headers.get('HX-Reswap')).toBe('innerHTML');
    expect(await res.text()).toContain('inline-error');
  });
});

describe('profileUpdateSchema password rules', () => {
  test('requires currentPassword when setting a new password', () => {
    const result = profileUpdateSchema.safeParse({
      password: 'NewPass123!',
      confirmPassword: 'NewPass123!',
    });
    expect(result.success).toBe(false);
  });

  test('accepts password change with currentPassword', () => {
    const result = profileUpdateSchema.safeParse({
      password: 'NewPass123!',
      confirmPassword: 'NewPass123!',
      currentPassword: 'OldPass123!',
    });
    expect(result.success).toBe(true);
  });

  test('allows profile update without password fields', () => {
    const result = profileUpdateSchema.safeParse({
      displayName: 'New Name',
    });
    expect(result.success).toBe(true);
  });
});

describe('nullable update/patch schemas (explicit field clearing)', () => {
  test('patchAssigneeSchema maps "" and "none" to null, omitted to undefined', () => {
    expect(patchAssigneeSchema.parse({ assigneeId: '' }).assigneeId).toBeNull();
    expect(patchAssigneeSchema.parse({ assigneeId: 'none' }).assigneeId).toBeNull();
    expect(patchAssigneeSchema.parse({}).assigneeId).toBeUndefined();
    expect(patchAssigneeSchema.parse({ assigneeId: 'user-1' }).assigneeId).toBe('user-1');
  });

  test('patchDueDateSchema maps "" to null and omitted to undefined', () => {
    expect(patchDueDateSchema.parse({ dueDate: '' }).dueDate).toBeNull();
    expect(patchDueDateSchema.parse({}).dueDate).toBeUndefined();
    expect(patchDueDateSchema.parse({ dueDate: '2026-12-31' }).dueDate).toBeInstanceOf(Date);
  });

  test('patchDescriptionSchema maps "" to null and omitted to undefined', () => {
    expect(patchDescriptionSchema.parse({ description: '' }).description).toBeNull();
    expect(patchDescriptionSchema.parse({}).description).toBeUndefined();
    expect(patchDescriptionSchema.parse({ description: 'hi' }).description).toBe('hi');
  });

  test('updateBoardSchema maps "" description to null and omitted to undefined', () => {
    expect(updateBoardSchema.parse({ description: '' }).description).toBeNull();
    expect(updateBoardSchema.parse({}).description).toBeUndefined();
  });

  test('updateColumnSchema maps "" wipLimit and color to null and omitted to undefined', () => {
    const cleared = updateColumnSchema.parse({ wipLimit: '', color: '' });
    expect(cleared.wipLimit).toBeNull();
    expect(cleared.color).toBeNull();
    const omitted = updateColumnSchema.parse({});
    expect(omitted.wipLimit).toBeUndefined();
    expect(omitted.color).toBeUndefined();
  });

  test('updateTeamSchema maps "" description to null and omitted to undefined', () => {
    expect(updateTeamSchema.parse({ description: '' }).description).toBeNull();
    expect(updateTeamSchema.parse({}).description).toBeUndefined();
  });

  test('bulkDeleteSchema rejects more than 200 task IDs', () => {
    const tooMany = Array.from({ length: 201 }, (_, i) => `t${i}`).join(',');
    expect(bulkDeleteSchema.safeParse({ taskIds: tooMany }).success).toBe(false);
    const ok = Array.from({ length: 200 }, (_, i) => `t${i}`).join(',');
    expect(bulkDeleteSchema.safeParse({ taskIds: ok }).success).toBe(true);
  });
});
