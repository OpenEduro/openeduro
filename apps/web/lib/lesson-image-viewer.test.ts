import { describe, expect, it } from 'vitest';
import { lessonImagePlatform, lessonImageViewer } from './lesson-image-viewer';

// `/learn/media/<lesson>/<file>` (PLAN 2.3c, ADR 0031): who asks, and for which platform's lesson.

describe("a lesson image's request", () => {
  it("is for the platform of the request's address, else the panel's platform of the session", () => {
    expect(lessonImagePlatform({ hostPlatformId: 'p-host', panelPlatformId: 'p-panel' })).toBe(
      'p-host',
    );
    // The editor on the app's own address, when that address serves no single platform.
    expect(lessonImagePlatform({ hostPlatformId: null, panelPlatformId: 'p-panel' })).toBe(
      'p-panel',
    );
    expect(lessonImagePlatform({ hostPlatformId: null, panelPlatformId: null })).toBeNull();
  });

  it('comes from a student, checked against the lesson, or from a panel member, who previews it', () => {
    const open = { closed: false, timeZone: 'Europe/Warsaw' };

    expect(lessonImageViewer('student', 'u1', open)).toEqual({
      kind: 'student',
      userId: 'u1',
      timeZone: 'Europe/Warsaw',
    });
    for (const role of ['owner', 'admin', 'member', 'owner,admin']) {
      expect(lessonImageViewer(role, 'u1', open)).toEqual({ kind: 'panel' });
    }
  });

  it('comes from nobody without a place on the platform, or while the platform is closed', () => {
    expect(lessonImageViewer(null, 'u1', { closed: false, timeZone: 'UTC' })).toBeNull();
    expect(lessonImageViewer('owner', 'u1', { closed: true, timeZone: 'UTC' })).toBeNull();
    expect(lessonImageViewer('student', 'u1', { closed: true, timeZone: 'UTC' })).toBeNull();
  });
});
