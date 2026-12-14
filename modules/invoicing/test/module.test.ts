import { randomBytes } from 'node:crypto';
import { createSecretBox, type EventBus } from '@openeduro/platform';
import { describe, expect, it } from 'vitest';
import {
  InvoicingBuyer,
  InvoicingConnection,
  InvoicingDocument,
  InvoicingSettings,
  InvoicingVatRate,
  documentQueued,
  invoicingModule,
} from '../src/index';
import en from '../src/messages/en.json' with { type: 'json' };
import pl from '../src/messages/pl.json' with { type: 'json' };
import { createFakeInvoicing } from '../src/testing';

/** Every key path of a messages tree, e.g. `errors.not-found`. */
function keysOf(tree: Record<string, unknown>, prefix = ''): string[] {
  return Object.entries(tree).flatMap(([key, value]) =>
    typeof value === 'object' && value !== null
      ? keysOf(value as Record<string, unknown>, `${prefix}${key}.`)
      : [`${prefix}${key}`],
  );
}

describe('the invoicing module (ADR 0033)', () => {
  const module = invoicingModule({
    deps: () => ({ box: createSecretBox(randomBytes(32)), clients: createFakeInvoicing().clients }),
    events: () => Promise.resolve({} as EventBus),
  });

  it('registers its tables with their migration, its event and its messages', () => {
    expect(module.id).toBe('invoicing');
    expect(module.dependsOn).toEqual(['organization']);
    expect(module.entities).toEqual([
      InvoicingConnection,
      InvoicingSettings,
      InvoicingVatRate,
      InvoicingBuyer,
      InvoicingDocument,
    ]);
    expect(module.migrations.map((migration) => migration.name)).toEqual([
      expect.stringMatching(/^Migration\d{14}InvoicingInit$/),
      expect.stringMatching(/^Migration\d{14}DocumentInFlight$/),
      expect.stringMatching(/^Migration\d{14}DocumentAccount$/),
    ]);
    expect(module.emits).toEqual([documentQueued]);
    expect(module.messages).toEqual({ pl, en });
  });

  it('has every message in Polish and in English', () => {
    expect(keysOf(en).sort()).toEqual(keysOf(pl).sort());
  });
});
