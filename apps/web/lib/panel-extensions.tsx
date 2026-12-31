import type { ComponentType } from 'react';
import type { SettingsSection } from './settings-sections';

/*
 * Extension points of the creator panel for builds based on this app (ADR 0052). Empty here.
 *
 * - Such a build replaces only this file (and its test, which expects it empty). Its pages
 *   (`app/(core)/admin/(panel)/settings/<name>/page.tsx`) and its texts (a module's `messages`) are new files.
 * - The menu protects nothing. Every page calls `requirePlatform()` itself, and a page for owners and admins only also
 *   checks `canManageOrganization()`, whatever `managersOnly` says here.
 */

/**
 * A block under the panel's menu, for everyone who sees the panel; it may be an async Server Component.
 *
 * - It is rendered twice, in the sidebar and in the phone's menu, so it must not have fixed `id`s.
 * - It handles its own errors: one that escapes replaces the whole panel with the error page.
 * - It does not refresh when people move between pages, because layouts do not render again then.
 */
export const SidebarUsage: ComponentType<{ tenantId: string }> | null = null;

/** Entries added at the end of the settings menu, in this order. */
export const settingsSections: readonly SettingsSection[] = [];
