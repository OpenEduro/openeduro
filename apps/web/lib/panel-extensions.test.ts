import { expect, it } from 'vitest';
import { settingsSections, SidebarUsage } from './panel-extensions';

it('adds nothing to the panel of the open-source app', () => {
  expect(SidebarUsage).toBeNull();
  expect(settingsSections).toEqual([]);
});
