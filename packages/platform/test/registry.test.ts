import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createRegistry, defineEvent, defineModule, on } from '../src/index';
import { activityModule, noteCreated, notesModule } from './fixtures';

const noop = async () => undefined;

describe('defineModule', () => {
  it.each(['Notes', 'notes_x', '1notes', ''])('rejects the module id %j', (id) => {
    expect(() => defineModule({ id, version: '1.0.0' })).toThrow(/module id/);
  });

  it('rejects an event whose name does not start with the module id', () => {
    const stray = defineEvent('other.thing-happened', z.object({}));

    expect(() => defineModule({ id: 'notes', version: '1.0.0', emits: [stray] })).toThrow(
      /must start with "notes\."/,
    );
  });
});

describe('createRegistry', () => {
  it('orders modules so that dependencies come first', () => {
    const registry = createRegistry([activityModule, notesModule]);

    expect(registry.modules.map((m) => m.id)).toEqual(['notes', 'activity']);
    expect(registry.migrations.map((m) => m.name)).toEqual([
      'Migration20261202100000NotesInit',
      'Migration20261202100100ActivityInit',
    ]);
  });

  it('rejects duplicate module ids', () => {
    expect(() => createRegistry([notesModule, notesModule])).toThrow(/duplicate module id "notes"/);
  });

  it('rejects a missing dependency', () => {
    expect(() => createRegistry([activityModule])).toThrow(/"activity" depends on "notes"/);
  });

  it('rejects a dependency cycle', () => {
    const a = defineModule({ id: 'a', version: '1.0.0', dependsOn: ['b'] });
    const b = defineModule({ id: 'b', version: '1.0.0', dependsOn: ['a'] });

    expect(() => createRegistry([a, b])).toThrow(/cycle/);
  });

  it('rejects listening to an event of a module that is not a dependency', () => {
    const outsider = defineModule({
      id: 'outsider',
      version: '1.0.0',
      listens: [on(noteCreated, 'sync', noop)],
    });

    expect(() => createRegistry([notesModule, outsider])).toThrow(/must depend on "notes"/);
  });

  it('names one job queue per job listener', () => {
    const registry = createRegistry([notesModule, activityModule]);

    expect(registry.jobQueues).toEqual(['activity/notes.note-created']);
  });

  it('collects i18n messages per module and locale', () => {
    const registry = createRegistry([notesModule, activityModule]);

    expect(registry.messages('en')).toEqual({
      notes: { title: 'Notes' },
      activity: { title: 'Activity' },
    });
  });
});
