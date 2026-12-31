import { defineEvent } from '@openeduro/platform';
import { z } from 'zod';

const connection = z.object({ connectionId: z.uuid() });

/** A service was connected: everyone with a marketing consent is sent to it. */
export const mailingConnected = defineEvent('mailing.connected', connection);
/** Some people have changes to send (`MailingContact.dueAt`). */
export const syncDue = defineEvent('mailing.sync-due', connection);
/** The service told which of the asked tags the person has (`hasTag`). */
export const tagsRead = defineEvent('mailing.tags-read', z.object({ userId: z.uuid() }));
